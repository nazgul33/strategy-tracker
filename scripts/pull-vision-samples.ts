/**
 * Pulls the screenshots the owner marked as test samples in production into the repository: logs in to the server, lists `GET /api/vision-samples`,
 * downloads every marked sample that is not in the repository yet into `resources/trade_images/samples/<captureId>.<ext>` and appends its expected
 * fills to `resources/trade_images/expected.json` (`mode: "at-least"`). Nothing changes on the server, and the server never writes into the repository:
 * this script is the only way a sample travels. The owner reviews the diff and commits. Run it from the repo ROOT, on the dev side:
 *
 *   SAMPLES_SERVER_URL=https://... APP_PASSWORD=... bun scripts/pull-vision-samples.ts [--skip <captureId>]...
 *
 * `--skip <captureId>` leaves one sample out (any number). The address and the password are read from the environment and never printed.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { EXPECTED_FILE, readExpected, TRADE_IMAGES_DIR, writeExpected, type ExpectedFill, type ExpectedTable } from './vision-samples-table'
import { stripMetadata } from './vision-samples-strip'

/** A failure with a message that is safe to print: it never carries the address, the password or the token. */
export class PullError extends Error {}

export interface PullOptions {
  baseUrl: string
  password: string
  skip: ReadonlySet<number>
  /** `resources/trade_images`; the images go to its `samples` folder. */
  dir: string
  expectedFile: string
  fetchImpl?: typeof fetch
  log: (line: string) => void
}

export interface PullResult {
  /** The paths (under `dir`) pulled this time. */
  pulled: string[]
  /** The paths already in the repository (a file or an entry), left alone. */
  present: string[]
  /** The capture ids left out by `--skip`. */
  skipped: number[]
}

interface ListedSample { captureId: number; mime: string; masked?: boolean; markedAt: string; today: string; fills: ExpectedFill[] }

const isText = (v: unknown): v is string => typeof v === 'string'
const textOrNull = (v: unknown) => v === null || isText(v)
const MONEY = /^\d+(\.\d+)?$/
const DAY = /^\d{4}-\d\d-\d\d$/

function validFill(f: unknown): f is ExpectedFill {
  if (typeof f !== 'object' || f === null) return false
  const x = f as Record<string, unknown>
  return (x.side === 'buy' || x.side === 'sell') && isText(x.ticker) && x.ticker !== '' && Number.isInteger(x.shares) && (x.shares as number) > 0
    && isText(x.price) && MONEY.test(x.price) && (x.date === null || (isText(x.date) && DAY.test(x.date))) && textOrNull(x.orderType)
    && (x.orderPrice === null || (isText(x.orderPrice) && MONEY.test(x.orderPrice))) && (x.orderedShares === null || Number.isInteger(x.orderedShares)) && textOrNull(x.orderTime)
}

/** What the script trusts of an entry of the server's list: a positive whole capture id (it names a file), text where text goes, and fills of the right types. */
function validSample(s: unknown): s is ListedSample {
  if (typeof s !== 'object' || s === null) return false
  const x = s as Record<string, unknown>
  return Number.isInteger(x.captureId) && (x.captureId as number) > 0 && isText(x.mime) && isText(x.markedAt) && isText(x.today) && DAY.test(x.today)
    && (x.masked === undefined || typeof x.masked === 'boolean') && Array.isArray(x.fills) && x.fills.every(validFill)
}

/** An `http` address that is not this computer: the password would cross the network in clear. */
const isClearText = (baseUrl: string): boolean => {
  try {
    const u = new URL(baseUrl)
    return u.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  } catch {
    return false
  }
}

/** Runs one local step; a failure becomes a fixed text that names the step and nothing else (no path, address or secret). */
function step<T>(what: string, go: () => T): T {
  try {
    return go()
  } catch {
    throw new PullError(what)
  }
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }

export function parseArgs(args: readonly string[]): { skip: Set<number> } | { error: string } {
  const skip = new Set<number>()
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    const value = arg === '--skip' ? args[++i] : arg.startsWith('--skip=') ? arg.slice('--skip='.length) : undefined
    if (value === undefined && !arg.startsWith('--skip')) return { error: `unknown argument ${arg}` }
    const id = Number(value)
    if (value === undefined || !/^\d+$/.test(value) || !Number.isInteger(id) || id <= 0) return { error: '--skip needs a capture id (a whole number above 0)' }
    skip.add(id)
  }
  return { skip }
}

export async function pullSamples(o: PullOptions): Promise<PullResult> {
  if (isClearText(o.baseUrl)) o.log('warning: SAMPLES_SERVER_URL is not https: the password crosses the network in clear')
  const base = o.baseUrl.replace(/\/+$/, '')
  const doFetch = o.fetchImpl ?? globalThis.fetch
  // A network error can carry the address in its text, so it is replaced by a fixed message.
  const call = async (path: string, init?: RequestInit): Promise<Response> => {
    try {
      return await doFetch(`${base}${path}`, init)
    } catch {
      throw new PullError('could not reach the server: check SAMPLES_SERVER_URL')
    }
  }

  const login = await call('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: o.password }) })
  if (!login.ok) throw new PullError(`login failed (HTTP ${login.status}): check APP_PASSWORD`)
  const token = ((await login.json().catch(() => null)) as { token?: unknown } | null)?.token
  if (typeof token !== 'string' || token === '') throw new PullError('login failed: the server gave no session')
  const headers = { Authorization: `Bearer ${token}` }

  const listed = await call('/api/vision-samples', { headers })
  if (!listed.ok) throw new PullError(`could not list the samples (HTTP ${listed.status})`)
  const samples = ((await listed.json().catch(() => null)) as { samples?: ListedSample[] } | null)?.samples
  if (!Array.isArray(samples)) throw new PullError('could not list the samples: the answer was not a list')

  const result: PullResult = { pulled: [], present: [], skipped: [] }
  if (samples.length === 0) o.log('No marked samples on the server.')
  const table = step('could not read the expected table', () => readExpected(o.expectedFile))
  for (const sample of samples as unknown[]) {
    if (!validSample(sample)) { o.log('skipped a sample: its data is not in the expected shape'); continue }
    const ext = EXT[sample.mime]
    if (o.skip.has(sample.captureId)) { result.skipped.push(sample.captureId); o.log(`skipped capture ${sample.captureId} (--skip)`); continue }
    if (ext === undefined || sample.fills.length === 0) { o.log(`skipped capture ${sample.captureId}: ${ext === undefined ? 'an image type the check cannot read' : 'no expected fills'}`); continue }
    const path = `samples/${sample.captureId}.${ext}`
    if (existsSync(join(o.dir, path)) || path in table) { result.present.push(path); o.log(`already in the repository: ${path}`); continue }
    const image = await call(`/api/captures/${sample.captureId}/image`, { headers })
    if (!image.ok) throw new PullError(`could not download the image of capture ${sample.captureId} (HTTP ${image.status})`)
    const downloaded = new Uint8Array(await image.arrayBuffer().catch(() => new ArrayBuffer(0)))
    if (downloaded.length === 0) throw new PullError(`could not download the image of capture ${sample.captureId} (it is empty)`)
    const stripped = stripMetadata(downloaded, sample.mime)
    step(`could not write the image of capture ${sample.captureId}`, () => {
      mkdirSync(join(o.dir, 'samples'), { recursive: true })
      writeFileSync(join(o.dir, path), stripped.bytes)
    })
    table[path] = { note: `pulled from capture ${sample.captureId}, marked ${sample.markedAt.slice(0, 10)}`, mode: 'at-least', today: sample.today, fills: sample.fills }
    // Written at once, so a failure later on keeps what is already pulled (a second run goes on from there).
    step('could not write the expected table', () => writeExpected(table as ExpectedTable, o.expectedFile))
    result.pulled.push(path)
    o.log(`pulled ${path} (${sample.fills.length} expected fill${sample.fills.length === 1 ? '' : 's'})`)
    if (sample.masked !== true) o.log(`${path}: not masked: check the picture`)
    if (stripped.result === 'stripped') o.log(`${path}: removed hidden data from the picture`)
    else if (stripped.result === 'unchecked') o.log(`${path}: hidden data not checked for this type: check the picture`)
    else if (stripped.result === 'kept') o.log(`${path}: hidden data could not be checked: check the picture`)
  }
  if (samples.length > 0) o.log(`${result.pulled.length} pulled, ${result.present.length} already here, ${result.skipped.length} skipped.${result.pulled.length > 0 ? ' Review the diff and commit.' : ''}`)
  return result
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2))
  if ('error' in args) {
    console.error(`${args.error}\nusage: SAMPLES_SERVER_URL=... APP_PASSWORD=... bun scripts/pull-vision-samples.ts [--skip <captureId>]...`)
    return 2
  }
  const missing = ['SAMPLES_SERVER_URL', 'APP_PASSWORD'].filter((name) => !process.env[name])
  if (missing.length > 0) {
    console.error(missing.map((name) => `${name} is not set`).join('\n'))
    return 2
  }
  const baseUrl = process.env.SAMPLES_SERVER_URL!
  if (!/^https?:\/\//.test(baseUrl)) {
    console.error('SAMPLES_SERVER_URL must start with http:// or https://')
    return 2
  }
  try {
    await pullSamples({ baseUrl, password: process.env.APP_PASSWORD!, skip: args.skip, dir: TRADE_IMAGES_DIR, expectedFile: EXPECTED_FILE, log: (line) => console.log(line) })
    return 0
  } catch (e) {
    console.error(e instanceof PullError ? e.message : 'pulling the samples failed')
    return 1
  }
}

if (import.meta.main) process.exit(await main())
