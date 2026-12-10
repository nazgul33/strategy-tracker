import { normTicker } from '../src/db/repos-bars'
import type { SplitCalendarRepo, SplitCalendarRow } from '../src/domain/repo-types'

/** What a test gives `seed`: a ticker and a day, and any other column it wants to set. */
export type SeedRow = Pick<SplitCalendarRow, 'ticker' | 'effectiveOn'> & Partial<SplitCalendarRow>

/**
 * In-memory splitCalendarRepo that behaves as the real one: a row is unique by source, ticker and day; an answer updates the ratio,
 * the text and `lastSeenAt` of a row it has, sets its `missed` to 0 and touches no decision or told column (a row that was gone, `missed`
 * 2 or more, also loses `announcedAt`, `goneToldAt` and `askedAt`: it is a new announcement); a stored row of the source
 * dated on or after `from` that the answer lacks gets `missed` + 1; an empty answer changes nothing. `rows` is the table itself, so a
 * test may write to it; `seed` adds rows with defaults (a 2-for-1 split of Nasdaq's list, seen now, no decision).
 */
export function makeSplitCalendarFake(now: () => number = Date.now) {
  const rows: SplitCalendarRow[] = []
  let nextId = 1
  const add = (r: SeedRow): SplitCalendarRow => {
    const at = now()
    const row: SplitCalendarRow = {
      numerator: 2, denominator: 1, ratioText: '2 : 1', source: 'nasdaq', firstSeenAt: at, lastSeenAt: at, missed: 0,
      dismissedAt: null, askAfter: null, acknowledgedAt: null, announcedAt: null, goneToldAt: null, askedAt: null,
      ...r, id: r.id ?? nextId,
    }
    nextId = Math.max(nextId, row.id) + 1
    rows.push(row)
    return row
  }
  const byDay = (a: SplitCalendarRow, b: SplitCalendarRow) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : a.id - b.id)
  const copy = (r: SplitCalendarRow): SplitCalendarRow => ({ ...r })
  const row = (id: number) => rows.find((r) => r.id === id)

  const splitCalendarRepo = {
    async applyAnswer(source, from, answer) {
      if (answer.length === 0) return
      const listed = new Set(answer.map((r) => `${normTicker(r.symbol)}|${r.effectiveOn}`))
      const lacking = rows.filter((r) => r.source === source && r.effectiveOn >= from && !listed.has(`${r.ticker}|${r.effectiveOn}`))
      for (const r of answer) {
        const ticker = normTicker(r.symbol)
        const had = rows.find((x) => x.source === source && x.ticker === ticker && x.effectiveOn === r.effectiveOn)
        if (had) {
          // back from gone (two misses or more): announced, told gone and asked no more
          if (had.missed >= 2) Object.assign(had, { announcedAt: null, goneToldAt: null, askedAt: null })
          Object.assign(had, { numerator: r.numerator, denominator: r.denominator, ratioText: r.ratioText, lastSeenAt: now(), missed: 0 })
        }
        else add({ ticker, effectiveOn: r.effectiveOn, numerator: r.numerator, denominator: r.denominator, ratioText: r.ratioText, source })
      }
      for (const r of lacking) r.missed += 1
    },
    async listedKeys(source, from) {
      return rows.filter((r) => r.source === source && r.effectiveOn >= from && r.missed === 0).map((r) => ({ ticker: r.ticker, effectiveOn: r.effectiveOn }))
    },
    async isEmpty() { return rows.length === 0 },
    async get(id) {
      const r = row(id)
      return r ? copy(r) : null
    },
    async listForTicker(ticker) {
      return rows.filter((r) => r.ticker === normTicker(ticker)).sort(byDay).map(copy)
    },
    async listForTickers(tickers, from) {
      const wanted = new Set(tickers.map(normTicker))
      return rows.filter((r) => wanted.has(r.ticker) && r.effectiveOn >= from).sort(byDay).map(copy)
    },
    async dismiss(id) { const r = row(id); if (r) r.dismissedAt = now() },
    async restore(id) { const r = row(id); if (r) { r.dismissedAt = null; r.askedAt = null } },
    async watch(id, askAfter) { const r = row(id); if (r) { r.askAfter = askAfter; r.askedAt = null } },
    async acknowledge(id) { const r = row(id); if (r) r.acknowledgedAt = now() },
    async mark(id, what) {
      const r = row(id)
      if (r) r[what === 'announced' ? 'announcedAt' : what === 'goneTold' ? 'goneToldAt' : 'askedAt'] = now()
    },
  } satisfies SplitCalendarRepo

  return { rows, splitCalendarRepo, seed: (seeds: readonly SeedRow[]): SplitCalendarRow[] => seeds.map(add) }
}
