import { defaultRegistry, MERITZ_TIME_ZONE, type AccountCheck, type Execution, type Holding, type OrderState, type PlatformSession, type ReservationState, type SymbolRef } from '../packages/brokers/src/index'
import { addDays } from '../packages/calendar/src/index'
import type { ISODate } from '../packages/core/src/index'
import { formatUsd } from '../packages/core/src/index'
import { closeDb, getDb } from '../apps/server/src/db/client'
import { getBrokerRepos } from '../apps/server/src/db/repos-broker'
import { todayEt } from '../apps/server/src/domain/ny-time'
import { makeBrokerSessions } from '../apps/server/src/wire/broker/sessions'
import { makeSecretBox, parseBrokerKey } from '../apps/server/src/wire/broker/secret-box'

export function parseCheckArgs(argv: readonly string[]): { nickname: string; ticker: string } | { error: string } {
  let nickname: string | null = null
  let ticker = 'AAPL'
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--ticker') {
      const v = argv[++i]
      if (!v) return { error: '--ticker needs a value' }
      ticker = v.toUpperCase()
    } else if (nickname === null) nickname = a
    else return { error: `unexpected argument ${a}` }
  }
  if (nickname === null) return { error: 'usage: broker-check.ts "<nickname>" [--ticker T]' }
  return { nickname, ticker }
}

export interface CheckReport {
  check: AccountCheck
  holdings?: Holding[]; todayOrders?: OrderState[]; reservations?: ReservationState[]
  resolve?: SymbolRef | null; executions?: Record<string, Execution[]>
}

export async function runBrokerCheck(
  session: PlatformSession, opts: { ticker: string; today: ISODate; log: (line: string) => void },
): Promise<CheckReport> {
  const check = await session.check()
  opts.log(check.ok ? 'check ok' : `check failed: ${check.reason} ${check.code}`)
  if (!check.ok) return { check }
  const holdings = await session.holdings()
  const todayOrders = await session.todayOrders()
  const reservations = await session.reservations(addDays(opts.today, -7), addDays(opts.today, 30))
  const resolve = await session.resolve(opts.ticker)
  for (const o of todayOrders) {
    const line = feeLine(o)
    if (line) opts.log(line)
  }
  const executions: Record<string, Execution[]> = {}
  for (const o of todayOrders) {
    opts.log(`order ${o.ref.orderNo} placed ${timeColumns(o.placedAt, o.placedAtMs)}`)
    if (o.filledShares > 0) executions[o.ref.orderNo] = await session.executions(o.ref)
    for (const e of executions[o.ref.orderNo] ?? []) opts.log(`order ${o.ref.orderNo} execution ${e.execNo} ${timeColumns(e.filledAt, e.filledAtMs)}`)
  }
  return { check, holdings, todayOrders, reservations, resolve, executions }
}

/** One line per order with a fee: the commission, the local costs and their total, in USD. */
export function feeLine(o: OrderState): string | null {
  if (o.fee === null || o.feeParts === null) return null
  const part = (v: bigint | null) => (v === null ? 'none' : formatUsd(v))
  return `order ${o.ref.orderNo} fee commission ${part(o.feeParts.commission)} local ${part(o.feeParts.local)} total ${formatUsd(o.fee)}`
}

const clock = (zone: string) => new Intl.DateTimeFormat('en-CA', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

function wall(zone: string, ms: number): string {
  const p = Object.fromEntries(clock(zone).formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`
}

/** A Meritz time as the platform wrote it, the instant it parses to (UTC), and the same instant in New York and in Korea. */
export function timeColumns(raw: string, ms: number | null): string {
  if (ms === null) return `${raw} (not a time)`
  return `${raw} = ${new Date(ms).toISOString().slice(0, 19)}Z = ${wall('America/New_York', ms)} NY = ${wall(MERITZ_TIME_ZONE, ms)} KST`
}

export function reportJson(report: CheckReport): string {
  return JSON.stringify(report, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2)
}

async function main(): Promise<number> {
  const args = parseCheckArgs(process.argv.slice(2))
  if ('error' in args) { console.error(args.error); return 2 }
  const url = process.env.DATABASE_URL
  if (!url) { console.error('DATABASE_URL is required'); return 2 }
  const key = parseBrokerKey(process.env.BROKER_SECRET_KEY ?? '')
  if (!key) { console.error('BROKER_SECRET_KEY is missing or not 32 bytes of base64'); return 2 }
  const log = (line: string) => console.error(line)
  try {
    const { brokerAccountRepo } = getBrokerRepos(await getDb(url))
    const account = (await brokerAccountRepo.list()).find((a) => a.nickname === args.nickname)
    if (!account) { console.error(`no account named ${args.nickname}`); return 2 }
    const sessions = makeBrokerSessions({
      repo: brokerAccountRepo, registry: defaultRegistry(), box: makeSecretBox(key),
      fetch, now: Date.now, sleep: (ms) => Bun.sleep(ms), log,
    })
    const report = await runBrokerCheck(await sessions.session(account), { ticker: args.ticker, today: todayEt() as ISODate, log })
    console.log(reportJson(report))
    return report.check.ok ? 0 : 1
  } finally {
    await closeDb()
  }
}

if (import.meta.main) process.exit(await main())
