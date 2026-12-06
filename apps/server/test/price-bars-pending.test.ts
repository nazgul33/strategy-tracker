import { describe, expect, test } from 'bun:test'
import type { IntradayBar } from '@st/market-data/intraday'
import { candle } from './price-bar-fixture'
import { TICKER, TODAY, setup } from './price-bars-collect-fixture'

const WHOLE = 200_000n
const at = (date: string, i: number, close: bigint): IntradayBar => candle(date, i, { open: close, high: close, low: close, close })

// A split pending for the ticker, though the answer reports none: the recorder says so on the empty list.
function pendingFor(t: ReturnType<typeof setup>) {
  const asked: [string, number][] = []
  t.deps.recordSplits = async (ticker, reported) => { asked.push([ticker, reported.length]); return { recorded: 0, pending: 1 } }
  return asked
}

describe('collectBars: a pending split of the ticker holds an answer that reports none', () => {
  test('an intraday answer with no split is not stored: the run answers split-pending', async () => {
    const t = setup()
    const asked = pendingFor(t)
    t.intraday.bars = [at(TODAY, 0, WHOLE)]

    expect(await t.collect()).toBe('split-pending')

    expect(asked).toEqual([[TICKER, 0]])
    expect(t.stored()).toEqual([])
  })

  test('a daily answer with no split that guard 3 asks for holds the run before the intraday request', async () => {
    const t = setup()
    const asked = pendingFor(t)
    t.seed([at('2026-09-17', 0, WHOLE)])
    t.intraday.bars = [at(TODAY, 0, WHOLE)]

    expect(await t.collect('30m', '60d')).toBe('split-pending')

    expect(asked).toEqual([[TICKER, 0]])
    expect(t.intraday.calls).toEqual([])
    expect(t.closes()).toEqual([WHOLE])
  })
})
