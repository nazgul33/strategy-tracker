/**
 * Measures what the two candle backfills cost against the real price provider: the 30-minute `60d` and the 1-hour `730d`
 * request of a collect, each with the provider's answer and the store timed apart. Not part of the smoke.
 *
 * Run from the repo ROOT (applyMigrations resolves apps/server/db/migrations from cwd):
 *
 *   TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/measure-bar-backfill.ts [ticker]
 *
 * The ticker defaults to SOXL. It makes a scratch database st_measure_<random> on that server, applies the migrations, and
 * always drops it again; no other database is touched. The steps are those of `collectBars` in `market/price-bars.ts` with
 * no guard of a hold or a gap: the splits key read first, the request, `finishedBars`, then `priceBarRepo.store`.
 */
import { getDb, closeDb, applyMigrations } from '../apps/server/src/db/client'
import { getRepos } from '../apps/server/src/db/repos'
import { epochToEtDate, fetchIntradayBars, finishedBars, type BarSize } from '../packages/market-data/src/intraday'

const STEPS: { size: BarSize; range: '60d' | '730d' }[] = [
  { size: '30m', range: '60d' },
  { size: '1h', range: '730d' },
]

async function main(): Promise<void> {
  const parentUrl = process.env.TEST_DATABASE_URL ?? ''
  if (!/^mysql(2)?:\/\//.test(parentUrl)) {
    console.error('TEST_DATABASE_URL is required, e.g. mysql://root:test@127.0.0.1:3307/st_test')
    process.exit(1)
  }
  const ticker = (process.argv[2] ?? 'SOXL').toUpperCase()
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
    const { priceBarRepo } = getRepos(db)

    let total = 0
    for (const { size, range } of STEPS) {
      const key = await priceBarRepo.providerSplitsKey(ticker)
      const askedAt = new Date()
      const t0 = performance.now()
      const answer = await fetchIntradayBars(ticker, size, range)
      const fetchMs = Math.round(performance.now() - t0)
      const finished = finishedBars(answer.bars, askedAt)
      const today = epochToEtDate(Math.floor(Date.now() / 1000))
      const t1 = performance.now()
      const outcome = await priceBarRepo.store(ticker, size, finished, today, key)
      const storeMs = Math.round(performance.now() - t1)
      total += fetchMs + storeMs
      console.log(`${ticker} ${size} ${range}: ${finished.length} candles (answer ${answer.bars.length}), outcome ${outcome}, fetch ${fetchMs} ms, store ${storeMs} ms`)
    }
    console.log(`${ticker} total: ${total} ms`)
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
