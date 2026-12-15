/**
 * Serves the pending demo for the owner to try in a browser: `bun --no-env-file scripts/demo-pending-serve.ts [database] [--port <n>]`
 * (from the repository root, after `bun --no-env-file scripts/demo-pending.ts [database]` built the database).
 *
 * It builds the web app, starts the fake vision endpoint on 127.0.0.1 (the answers of the sample screenshots, `scripts/demo-pending-vision.ts`),
 * stores its URL as the demo database's `visionBaseUrl` setting, copies every sample screenshot into `apps/web/dist/demo-uploads/` so the browser
 * can fetch the file it uploads, and starts the server on the demo database with an environment of six keys of its own: no `.env`, no Telegram
 * token and no vision key of the owner reaches it.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { dirname, join } from 'node:path'
import { closeDb, getDb } from '../apps/server/src/db/client'
import { getRepos } from '../apps/server/src/db/repos'
import { dayHelpers, DEMO_PASSWORD, DEMO_SECRET, fail, parseDbName, PARENT_URL, storyDays } from './demo-pending-kit'
import { imageHash, SAMPLE_STORY, sampleAnswers, startFakeVision, STORY_TICKER, type Story, type VisionAnswer } from './demo-pending-vision'
import { readExpected, TRADE_IMAGES_DIR } from './vision-samples-table'

export const DEFAULT_DB = 'st_demo_pending'
export const DEFAULT_PORT = 8090
export const SERVER_ARGV: readonly string[] = ['bun', '--no-env-file', 'apps/server/src/main.ts']

const USAGE = 'usage: bun --no-env-file scripts/demo-pending-serve.ts [database] [--port <n>]'

/** The command line: the database name (default st_demo_pending, which must match ^st_demo_[a-z0-9_]+$) and the port (default 8090). */
export function parseServeArgs(args: string[]): { dbName: string; port: number } {
  let port = DEFAULT_PORT
  const rest: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (a === '--port' || a.startsWith('--port=')) {
      const given = a === '--port' ? args[++i] : a.slice('--port='.length)
      if (given === undefined || !/^\d+$/.test(given) || Number(given) < 1 || Number(given) > 65535) fail(`--port needs a whole number from 1 to 65535, got '${given ?? ''}'`)
      port = Number(given)
    } else if (a.startsWith('--')) fail(`unknown option ${a}; ${USAGE}`)
    else rest.push(a)
  }
  if (rest.length > 1) fail(USAGE)
  return { dbName: parseDbName(rest[0] ?? DEFAULT_DB), port }
}

/** The environment of the demo server: its database, password, secret and port, and the PATH and HOME it needs to start; nothing else. */
export function serveEnv(o: { dbName: string; port: number; password: string; secret: string; path: string; home: string }): Record<string, string> {
  return {
    DATABASE_URL: `${PARENT_URL}${o.dbName}`,
    APP_PASSWORD: o.password,
    SESSION_SECRET: o.secret,
    PORT: String(o.port),
    PATH: o.path,
    HOME: o.home,
  }
}

const STORY_LABEL: Record<Story, string> = { vr: 'VR', ib: 'IB', mr: 'MR' }
const STORY_ORDER: Story[] = ['vr', 'ib', 'mr']

/** One line per sample file: the story it feeds and the address the browser fetches it from. */
export function uploadLines(base: string, files: readonly string[]): string[] {
  const rank = (f: string): number => { const s = SAMPLE_STORY[f]; return s === undefined ? STORY_ORDER.length : STORY_ORDER.indexOf(s) }
  return [...files].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1)).map((f) => {
    const s = SAMPLE_STORY[f]
    const story = s === undefined ? 'no story: reads empty' : `${STORY_LABEL[s]} (${STORY_TICKER[s]})`
    return `  ${story.padEnd(24)}${base}/demo-uploads/${f}`
  })
}

const lanAddress = (): string => {
  for (const infos of Object.values(networkInterfaces())) for (const i of infos ?? []) if (i.family === 'IPv4' && !i.internal) return i.address
  return '127.0.0.1'
}

async function main(): Promise<void> {
  const { dbName, port } = parseServeArgs(process.argv.slice(2))
  if (!existsSync('apps/server/db/migrations')) fail('run this from the repository root: bun --no-env-file scripts/demo-pending-serve.ts')

  // the database must exist: this script builds nothing
  const parent = await getDb(PARENT_URL)
  const [found] = (await parent.$client.query('SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [dbName])) as unknown as [unknown[]]
  await closeDb()
  if (found.length === 0) fail(`the database ${dbName} does not exist: build it first with bun --no-env-file scripts/demo-pending.ts ${dbName}`)

  console.log('building the web app ...')
  const build = Bun.spawn(['bun', '--no-env-file', 'run', '--cwd', 'apps/web', 'build'], { stdout: 'inherit', stderr: 'inherit' })
  if ((await build.exited) !== 0) fail('the web build failed')

  // the answers of the sample screenshots, on the days a build of right now would have used
  const expected = readExpected()
  const { P } = dayHelpers(new Date())
  const answers = new Map<string, VisionAnswer>()
  for (const story of STORY_ORDER) {
    const mine = Object.fromEntries(Object.entries(expected).filter(([f]) => SAMPLE_STORY[f] === story))
    for (const [file, answer] of sampleAnswers(mine, { ticker: STORY_TICKER[story], days: storyDays(story, P) })) {
      answers.set(await imageHash(new Uint8Array(readFileSync(join(TRADE_IMAGES_DIR, file)))), answer)
    }
  }
  const vision = startFakeVision((hash) => answers.get(hash))

  const db = await getDb(PARENT_URL + dbName)
  const { settingsRepo } = getRepos(db)
  await settingsRepo.set('visionBaseUrl', vision.url)
  await settingsRepo.set('visionModel', 'demo-vision')
  await settingsRepo.set('visionApiKey', 'demo-key')
  await closeDb()

  const uploads = join('apps/web/dist/demo-uploads')
  for (const file of Object.keys(expected)) {
    const to = join(uploads, file)
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(join(TRADE_IMAGES_DIR, file), to)
  }

  const base = `http://${lanAddress()}:${port}`
  console.log(`\nthe demo is at ${base}/   password: ${DEMO_PASSWORD}   (database ${dbName}; the fake vision endpoint answers at ${vision.url})`)
  console.log('upload these pictures (open the link in the browser, save the picture, then upload it on the run\'s Pending tab):')
  for (const line of uploadLines(base, Object.keys(expected))) console.log(line)
  console.log(`the sample dates were moved onto the days before ${P(0)}: the VR samples onto ${storyDays('vr', P).join(' and ')}, the IB samples onto ${storyDays('ib', P).join(' and ')} (their run is DEMOK; one sample reads empty), the MR samples onto ${storyDays('mr', P).join(' and ')} (their run is DEMOM; they are stop sells)\n`)

  const server = Bun.spawn([...SERVER_ARGV], {
    env: serveEnv({ dbName, port, password: DEMO_PASSWORD, secret: DEMO_SECRET, path: process.env.PATH ?? '/usr/bin:/bin', home: process.env.HOME ?? '' }),
    stdout: 'inherit',
    stderr: 'inherit',
  })
  const stop = (): void => { server.kill() }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  const code = await server.exited
  vision.stop()
  process.exit(code)
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e)
    process.exit(1)
  })
}
