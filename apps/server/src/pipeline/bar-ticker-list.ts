import type { BarSource } from '../domain/repo-types'
import { liveTickers, type LiveRepos } from './close-catchup'

export interface TickerList {
  tickers: { ticker: string; source: BarSource }[]
  /** Any of the three run lists threw: the live tickers of that strategy are missing from `tickers`. */
  runsFailed: boolean
}

const upper = (t: string): string => String(t).trim().toUpperCase()

/**
 * The tickers a run collects, in order: the live ones (source `run`), then the owner's, then those a simulation used lately (source
 * `sim`), each once, the first source winning; the status route, the split calendar, the split sweep and the two notices ask it too,
 * each under its own `label`. A list that throws is logged under the label and counts as none; `runsFailed` says that a run list did.
 */
export async function tickerList(
  deps: { repos: LiveRepos },
  ownerTickers: () => Promise<string[]>,
  simTickers: () => Promise<string[]>,
  label: string,
): Promise<TickerList> {
  const tickers: TickerList['tickers'] = []
  const seen = new Set<string>()
  let runsFailed = false
  const add = (raw: string, source: BarSource) => {
    const ticker = upper(raw)
    if (ticker === '' || seen.has(ticker)) return
    seen.add(ticker)
    tickers.push({ ticker, source })
  }
  for (const t of await liveTickers(deps, label, () => { runsFailed = true })) add(t, 'run')
  try {
    for (const t of await ownerTickers()) add(t, 'owner')
  } catch (e) {
    console.error(`${label}: owner list failed:`, String(e))
  }
  try {
    for (const t of await simTickers()) add(t, 'sim')
  } catch (e) {
    console.error(`${label}: sim list failed:`, String(e))
  }
  return { tickers, runsFailed }
}

/**
 * The list's tickers as they are, unless a run list failed: then the stored `run` tickers the list lacks are appended with the source `run`,
 * so that a list that could not be read does not drop them. A `stored` that throws is logged under the label and the list is used as it is.
 */
export async function withStoredRuns(list: TickerList, stored: () => Promise<string[]>, label: string): Promise<TickerList['tickers']> {
  if (!list.runsFailed) return list.tickers
  try {
    const seen = new Set(list.tickers.map((x) => x.ticker))
    const extra: TickerList['tickers'] = []
    for (const raw of await stored()) {
      const ticker = upper(raw)
      if (ticker === '' || seen.has(ticker)) continue
      seen.add(ticker)
      extra.push({ ticker, source: 'run' })
    }
    return [...list.tickers, ...extra]
  } catch (e) {
    console.error(`${label}: stored run tickers could not be read:`, String(e))
    return list.tickers
  }
}
