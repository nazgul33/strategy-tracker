import type { HttpRepoSurface } from '../src/http/app'
import type { SeedsCloses } from './price-seed'
import { normTicker } from '../src/db/repos-bars'

// The in-memory daily bars and bar coverage of the HTTP fakes.
export function makePriceFakes() {
  type FakeBar = { ticker: string; tradeDate: string; open?: bigint; high?: bigint; low?: bigint; close: bigint }
  const priceHistory: FakeBar[] = []
  const priceHistoryRepo = {
    async upsertMany(rows: { ticker: string; tradeDate: string; close: bigint }[]) {
      for (const r of rows) {
        const ticker = normTicker(r.ticker)
        const hit = priceHistory.find((x) => x.ticker === ticker && x.tradeDate === r.tradeDate)
        if (hit) hit.close = r.close
        else priceHistory.push({ ...r, ticker })
      }
      return rows.length
    },
    async upsertClose(r: { ticker: string; tradeDate: string; close: bigint; high?: bigint | null }) {
      const row: FakeBar = { ticker: normTicker(r.ticker), tradeDate: r.tradeDate, close: r.close, ...(r.high == null ? {} : { high: r.high }) }
      const hit = priceHistory.find((x) => x.ticker === row.ticker && x.tradeDate === row.tradeDate)
      if (hit) Object.assign(hit, row)
      else priceHistory.push(row)
    },
    async upsertBars(rows: Required<FakeBar>[]) {
      for (const r of rows) {
        const row = { ...r, ticker: normTicker(r.ticker) }
        const hit = priceHistory.find((x) => x.ticker === row.ticker && x.tradeDate === row.tradeDate)
        if (hit) Object.assign(hit, row)
        else priceHistory.push(row)
      }
      return rows.length
    },
    async listForTicker(ticker: string, from?: string) {
      const t = normTicker(ticker)
      return priceHistory
        .filter((r) => r.ticker === t && (!from || r.tradeDate >= from))
        .sort((a, b) => (a.tradeDate < b.tradeDate ? -1 : 1))
        .map((r) => ({ ...r, high: r.high ?? null }))
    },
    async listBars(ticker: string, from: string, to: string) {
      const t = normTicker(ticker)
      return priceHistory
        .filter((r) => r.ticker === t && r.tradeDate >= from && r.tradeDate <= to && r.open !== undefined && r.high !== undefined && r.low !== undefined)
        .sort((a, b) => (a.tradeDate < b.tradeDate ? -1 : 1))
        .map((r) => ({ tradeDate: r.tradeDate, open: r.open!, high: r.high!, low: r.low!, close: r.close }))
    },
    async oldestDate(ticker: string): Promise<string | null> { return (await priceHistoryRepo.listForTicker(ticker))[0]?.tradeDate ?? null },
    async latestDate(ticker: string): Promise<string | null> { return (await priceHistoryRepo.listForTicker(ticker)).at(-1)?.tradeDate ?? null },
    async latestClose(ticker: string): Promise<{ tradeDate: string; close: bigint } | null> {
      const t = normTicker(ticker)
      const last = priceHistory.filter((r) => r.ticker === t).sort((a, b) => (a.tradeDate < b.tradeDate ? -1 : 1)).at(-1)
      return last ? { tradeDate: last.tradeDate, close: last.close } : null
    },
    async insertMissingCloses(ticker: string, rows: { date: string; close: bigint; high: bigint | null }[]) {
      const t = normTicker(ticker)
      const added = rows.filter((r) => !priceHistory.some((x) => x.ticker === t && x.tradeDate === r.date))
      for (const r of added) priceHistory.push({ ticker: t, tradeDate: r.date, close: r.close, ...(r.high === null ? {} : { high: r.high }) })
      return added.map((r) => r.date).sort()
    },
  } satisfies HttpRepoSurface['priceHistoryRepo'] & SeedsCloses
  const coverage: { ticker: string; fromDate: string; toDate: string }[] = []
  const dayNum = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000)
  const barCoverageRepo = {
    async list(ticker: string) {
      const t = normTicker(ticker)
      return coverage.filter((c) => c.ticker === t).sort((a, b) => (a.fromDate < b.fromDate ? -1 : 1)).map((c) => ({ fromDate: c.fromDate, toDate: c.toDate }))
    },
    async add(rawTicker: string, fromDate: string, toDate: string) {
      if (fromDate > toDate) throw new Error(`bar coverage: inverted range ${fromDate}..${toDate} (from is after to)`)
      const ticker = normTicker(rawTicker)
      let from = fromDate
      let to = toDate
      for (let i = coverage.length - 1; i >= 0; i--) {
        const c = coverage[i]
        if (c.ticker !== ticker || dayNum(c.fromDate) > dayNum(toDate) + 1 || dayNum(c.toDate) < dayNum(fromDate) - 1) continue
        if (c.fromDate < from) from = c.fromDate
        if (c.toDate > to) to = c.toDate
        coverage.splice(i, 1)
      }
      coverage.push({ ticker, fromDate: from, toDate: to })
    },
  } satisfies HttpRepoSurface['barCoverageRepo']
  return { priceHistory, priceHistoryRepo, coverage, barCoverageRepo }
}
