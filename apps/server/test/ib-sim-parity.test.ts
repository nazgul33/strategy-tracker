import { describe, expect, test } from 'bun:test'
import { simulateIb } from '../src/sim/ib-sim'
import type { IbSimResult } from '../src/sim/ib-sim-types'
import { silence } from './ib-day-fixture'
import { driveRealRun } from './ib-sim-real'
import { simStory } from './ib-sim-story'

const fillKey = (f: IbSimResult['fills'][number]) => [f.filledOn, f.side, f.shares, f.price, f.fee, f.source, f.orderKind, f.orderPrice, f.dayPart]

describe.each([false, true])('a real run settled as assumed every evening and the sim agree (compounding %p)', (compounding) => {
  test('one price story: fills, morning plans, cycles and books', async () => {
    const story = simStory({ compounding })
    const sim = simulateIb(
      { ticker: story.ticker, from: story.firstDay, to: story.lastDay, settings: story.settings, costPpm: story.costPpm },
      { daily: story.daily, candles: story.candles },
    )
    const restore = silence()
    const real = await driveRealRun(story).finally(restore)

    // the story reaches what it must
    const kinds = new Set(sim.days.map((d) => d.kind))
    for (const k of ['first-half', 'second-half', 'reverse'] as const) expect(kinds.has(k)).toBe(true)
    expect(sim.days.some((d) => JSON.parse(d.stateJson).returned === true)).toBe(true)
    expect(sim.cycles.length).toBeGreaterThanOrEqual(2)
    const seen = (session: string) => sim.days.some((d) => {
      const tp = d.filled.takeProfit
      return tp?.outcome === 'filled' && tp.seen?.by === 'candle' && tp.seen.session === session
    })
    for (const session of ['pre', 'regular', 'post']) expect(seen(session)).toBe(true)
    expect(sim.days.filter((d) => d.candles === 'none')).toHaveLength(1)
    if (compounding) expect(sim.cycles[1]!.poolCents).not.toBe(story.settings.poolCents)
    expect(sim.stop).toBeNull()

    // fills
    expect(sim.fills.map(fillKey)).toEqual(real.fills.map(fillKey))

    // the real run's log: one 'morning' row a day, nothing else
    expect(real.logs.every((r) => r.kind === 'morning')).toBe(true)
    const morning = new Map(real.logs.map((r) => [r.tradeDate, r]))
    expect(morning.size).toBe(real.logs.length)
    expect(real.logs).toHaveLength(sim.days.length)
    for (const d of sim.days) {
      const row = morning.get(d.date)!
      expect(row.stateJson).toBe(d.stateJson)
      expect(row.ordersJson).toBe(d.ordersJson)
      expect(row.explainJson).toBe(d.explainJson)
    }

    // cycles
    const cycleKey = (c: IbSimResult['cycles'][number]) => [c.seq, c.startDate, c.poolCents, c.surplusCents, c.costPpm]
    expect(sim.cycles.map(cycleKey)).toEqual(real.cycles.map(cycleKey))

    // books: the end of a sim day is the next morning's
    sim.days.forEach((d, i) => {
      const next = sim.days[i + 1]
      if (!next || next.cycleSeq !== d.cycleSeq) return
      const state = JSON.parse(morning.get(next.date)!.stateJson)
      expect([d.shares, d.avg === null ? null : d.avg.toString(), d.cashCents]).toEqual([state.shares, state.avg, state.cashCents])
    })
  })
})
