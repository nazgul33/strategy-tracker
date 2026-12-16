/**
 * The pending demo seed: a database of runs with screenshot fills waiting, to try "Confirm checked" in a browser. Not part of the tests.
 *
 *   bun --no-env-file scripts/demo-pending.ts [database] [--at <ISO instant>]      (from the repository root; MariaDB st-mariadb-test on 127.0.0.1:3307)
 *
 * `database` defaults to st_demo_pending and must match ^st_demo_[a-z0-9_]+$: the script drops and recreates that database (no other one is
 * touched), applies the migrations, builds the stories through the real routes and the capture pipeline (a fake vision endpoint answers the
 * uploads, every upload sends a rendered story picture), checks each story through the pending view routes and prints the check count.
 *   DEMOV, DEMOW  Value Rebalancing: a buy day of 30 rungs from three screenshots, a sell day of five rows, a second run with one waiting row
 *   DEMOX         Value Rebalancing: a day whose first screenshot is already booked through the press and whose second screenshot waits (made last)
 *   DEMOK, DEMOL  Infinite Buying: a flagged day, an assumed day, a day of screenshot rows and a day nothing filled on (DEMOK); the cycle-end and
 *                 early-loss asks of a press (DEMOL)
 *   DEMOM, DEMON  Mean reversion: a buy day of seven lines from two screenshots (two corrections, a same, a differs, a booked-only fill, a new row, a row with
 *                 no price read) and a sell that needs a bucket (DEMOM); a buy and a sell that two buckets can take once the buy is booked: two presses (DEMON)
 * `--at 2026-12-11T10:00:00-05:00` builds as of that instant. The days are the order day of the instant and the trading days before it.
 * To try it: bun --no-env-file scripts/demo-pending-serve.ts [database] [--port <n>] (builds the web app, starts the fake vision endpoint and the server).
 */
import { existsSync } from 'node:fs'
import { applyMigrations, closeDb, getDb } from '../apps/server/src/db/client'
import { getRepos } from '../apps/server/src/db/repos'
import { makeInTransaction } from '../apps/server/src/db/transaction'
import { createApp, type HttpDeps } from '../apps/server/src/http/app'
import { makeCaptureRouting } from '../apps/server/src/wire/capture-route'
import { makeLiveSettings } from '../apps/server/src/wire/live-settings'
import { parseEnv, todayEt } from '../apps/server/src/wire/deps'
import { checkCount, dayHelpers, DEMO_PASSWORD, DEMO_SECRET, fail, parseDbName, PARENT_URL, Refusal, staysRightUntil, type Demo, type Made } from './demo-pending-kit'
import { startFakeVision, type VisionAnswer } from './demo-pending-vision'
import { storyIb, verifyIb } from './demo-pending-ib'
import { storyMr, verifyMr } from './demo-pending-mr'
import { storyVr, verifyVr } from './demo-pending-vr'
import { storyVrQ2, verifyVrQ2 } from './demo-pending-vr-q2'
import { verifyUploads } from './demo-pending-uploads'

const DEFAULT_DB = 'st_demo_pending'
const USAGE = 'usage: bun --no-env-file scripts/demo-pending.ts [database] [--at <ISO instant>]'

/** An ISO date and time that ends in `Z` or an offset of the form `+hh:mm`. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/

/** The command line: the database name (default st_demo_pending) and the instant given by `--at`, if any. Refuses before anything is touched. */
export function parseArgs(args: string[]): { dbName: string; at: Date | null } {
  const atIndex = args.indexOf('--at')
  let at: Date | null = null
  if (atIndex >= 0) {
    const given = args[atIndex + 1] ?? ''
    // A date alone or a local time has no instant: only an offset (`Z` or `+hh:mm`) names one.
    at = ISO_INSTANT.test(given) ? new Date(given) : new Date(Number.NaN)
    if (Number.isNaN(at.getTime())) fail('--at needs an ISO instant with an offset, for example --at 2026-12-11T10:00:00-05:00')
  }
  const rest = atIndex < 0 ? args : args.filter((_, i) => i !== atIndex && i !== atIndex + 1)
  const unknown = rest.filter((a) => a.startsWith('--'))
  if (unknown.length > 0) fail(`unknown option ${unknown[0]}; ${USAGE}`)
  if (rest.length > 1) fail(USAGE)
  return { dbName: parseDbName(rest[0] ?? DEFAULT_DB), at }
}

async function main(): Promise<void> {
  const { dbName, at } = parseArgs(process.argv.slice(2))
  if (!existsSync('apps/server/db/migrations')) fail('run this from the repository root: bun --no-env-file scripts/demo-pending.ts')
  const instant = at ?? new Date()
  const { today, orderDay, P } = dayHelpers(instant)

  // database
  let db = await getDb(PARENT_URL)
  await db.$client.query(`DROP DATABASE IF EXISTS \`${dbName}\``)
  await db.$client.query(`CREATE DATABASE \`${dbName}\``)
  await closeDb()
  db = await getDb(PARENT_URL + dbName)
  await applyMigrations(db)
  const repos = getRepos(db)
  await repos.settingsRepo.set('digestLang', 'en')
  console.log(`database ${dbName} created, migrations applied; order day ${orderDay}${at ? ` (as of ${at.toISOString()})` : ''}, previous trading days ${[1, 2, 3, 4].map(P).join(', ')}`)

  // a fake vision endpoint for the uploads: it answers by the picture
  const answers = new Map<string, VisionAnswer>()
  const vision = startFakeVision((hash) => answers.get(hash))
  try {
    // the in-process HTTP app, on the instant's clock with `--at`
    const live = makeLiveSettings({ settingsRepo: repos.settingsRepo, env: { visionBaseUrl: vision.url, visionModel: 'demo-vision', visionApiKey: 'demo-key', digestLang: 'en' } })
    const http: HttpDeps = {
      repos: repos as unknown as HttpDeps['repos'],
      inTransaction: makeInTransaction(db),
      password: DEMO_PASSWORD,
      sessionSecret: DEMO_SECRET,
      today: at ? () => today : todayEt,
      ...(at ? { now: () => at } : {}),
      defaultSettings: { defaultCostPpm: parseEnv({ DATABASE_URL: 'x', APP_PASSWORD: 'x', SESSION_SECRET: 'x' }).defaultCostPpm },
      live,
      triggerMorning: async () => 'unused',
      fetchDailyBars: async () => [],
      allowedChatIds: [], // as the server runs without a Telegram token: notices are recorded for the web, sends are only logged
      send: async () => {},
      routeCapture: (request, emit) => routeCapture(request, emit),
    }
    const routeCapture = makeCaptureRouting({ maskScreenshots: false, repos: repos as never, getVision: live.vision, today: () => http.today() })
    const app = createApp(http)
    const login = await app.request('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: DEMO_PASSWORD }) })
    const { token } = (await login.json()) as { token: string }
    const req: Demo['req'] = async (method, path, body) =>
      app.request(`/api${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) })
    const postForm: Demo['postForm'] = async (path, form) => app.request(path, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form })
    const d: Demo = { db, repos, req, postForm, answers, today, orderDay, P, at: instant, http }

    const made: Made[] = []
    const stories = [{ story: storyVr, verify: verifyVr }, { story: storyIb, verify: verifyIb }, { story: storyMr, verify: verifyMr }, { story: storyVrQ2, verify: verifyVrQ2 }]
    for (const s of stories) {
      const m = await s.story(d)
      made.push(...m)
      for (const one of m) console.log(`  seeded ${one.label}: #${one.id} ${one.name}`)
    }
    for (const s of stories) await s.verify(d, made)
    await verifyUploads(d, made)

    console.log('')
    for (const m of made) console.log(`  ${m.label.padEnd(8)} ${m.ticker.padEnd(6)} run #${m.id}  ${m.look}`)
    console.log(`\n${checkCount()} checks passed; database ${dbName} is left in place`)
    console.log(`the data are right until ${staysRightUntil(orderDay)}: its days are the trading days before the order day ${orderDay}, and the serve script puts the sample pictures on days of the seed's own (P(3) and P(4) for VR and MR, P(3) for IB), whatever the day it runs`)
  } finally {
    vision.stop()
  }
  await closeDb()
}

if (import.meta.main) {
  main().catch(async (e) => {
    // a refusal and a failed check say it in their message; any other error is printed once, whole
    console.error(e instanceof Refusal || (e instanceof Error && e.message.startsWith('DEMO CHECK FAILED')) ? e.message : e)
    try { await closeDb() } catch { /* ignore */ }
    process.exit(1)
  })
}
