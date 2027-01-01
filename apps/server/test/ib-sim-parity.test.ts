import { describe, expect, test } from 'bun:test'
import { simulateIb } from '../src/sim/ib-sim'
import type { IbSimResult } from '../src/sim/ib-sim-types'
import { silence } from './ib-day-fixture'
import { driveRealRun } from './ib-sim-real'
import { simStory, type SimStory } from './ib-sim-story'

const fillKey = (f: IbSimResult['fills'][number]) => [f.filledOn, f.side, f.shares, f.price, f.fee, f.source, f.orderKind, f.orderPrice, f.dayPart]

async function bothRuns(story: SimStory) {
  const sim = simulateIb(
    { ticker: story.ticker, from: story.firstDay, to: story.lastDay, settings: story.settings, costPpm: story.costPpm },
    { daily: story.daily, candles: story.candles },
  )
  const restore = silence()
  const real = await driveRealRun(story).finally(restore)
  return { sim, real }
}

function expectParity(sim: IbSimResult, real: Awaited<ReturnType<typeof driveRealRun>>) {
  // fills
  expect(sim.fills.map(fillKey)).toEqual(real.fills.map(fillKey))

  // the real run's log: one 'morning' row a day, nothing else
  expect(real.logs.every((r) => r.kind === 'morning')).toBe(true)
  const morning = new Map(real.logs.map((r) => [r.tradeDate, r]))
  expect(morning.size).toBe(real.logs.length)
  expect(real.logs).toHaveLength(sim.days.length)
  for (const d of sim.days) {
    const row = morning.get(d.date)!
    // The day with no candle stands on the last close in the simulator; the real run has that close stored as the day's price.
    const asStored = (json: string) => d.candles === 'none'
      ? json.replace('"provisional":true', '"provisional":false').replace('"provisional-close"', '"premarket"') : json
    expect(row.stateJson).toBe(asStored(d.stateJson))
    expect(row.ordersJson).toBe(d.ordersJson)
    expect(row.explainJson).toBe(asStored(d.explainJson))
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
}

describe.each([false, true])('a real run settled as assumed every evening and the sim agree (compounding %p)', (compounding) => {
  test('one price story: fills, morning plans, cycles and books', async () => {
    const story = simStory({ compounding })
    const { sim, real } = await bothRuns(story)

    // the story reaches what it must
    const kinds = new Set(sim.days.map((d) => d.kind))
    for (const k of ['first-half', 'second-half', 'reverse'] as const) expect(kinds.has(k)).toBe(true)
    expect(sim.days.some((d, i) => i > 0 && sim.days[i - 1]!.kind === 'reverse' && d.kind !== 'reverse' && d.cycleSeq === sim.days[i - 1]!.cycleSeq)).toBe(true)
    expect(sim.cycles.length).toBeGreaterThanOrEqual(2)
    const seen = (session: string) => sim.days.some((d) => {
      const tp = d.filled.takeProfit
      return tp?.outcome === 'filled' && tp.seen?.by === 'candle' && tp.seen.session === session
    })
    for (const session of ['pre', 'regular', 'post']) expect(seen(session)).toBe(true)
    expect(sim.days.filter((d) => d.candles === 'none')).toHaveLength(1)
    if (compounding) expect(sim.cycles[1]!.poolCents).not.toBe(story.settings.poolCents)
    expect(sim.stop).toBeNull()

    expectParity(sim, real)
  })
})

test('a non-default threshold: the real run and the sim agree, and reverse mode starts earlier than in the default story', async () => {
  const firstReverse = (r: IbSimResult) => r.days.find((d) => d.kind === 'reverse')!.date
  const byDefault = await bothRuns(simStory({ compounding: false }))
  const story = simStory({ compounding: false, reverseAboveTenths: 174 })
  const { sim, real } = await bothRuns(story)

  expect(story.settings.reverseAboveTenths).toBe(174)
  expect(firstReverse(sim) < firstReverse(byDefault.sim)).toBe(true)
  expect(sim.cycles.length).toBeGreaterThanOrEqual(2)
  expect(sim.stop).toBeNull()

  const cycle2 = sim.days.find((d) => d.cycleSeq === 2)!
  expect(JSON.parse(cycle2.stateJson).reverseAboveTenths).toBe(174)
  const realCycle2 = real.logs.find((r) => r.tradeDate === cycle2.date)!
  expect(JSON.parse(realCycle2.stateJson).reverseAboveTenths).toBe(174)

  expectParity(sim, real)
})

test('the price trigger: the real run and the sim agree, reverse mode is entered by price and earlier than in the default story', async () => {
  const firstReverse = (r: IbSimResult) => r.days.find((d) => d.kind === 'reverse')!.date
  const byDefault = await bothRuns(simStory({ compounding: false }))
  const story = simStory({ compounding: false, reverseOnPrice: true })
  const { sim, real } = await bothRuns(story)

  expect(story.settings.reverseOnPrice).toBe(true)
  const byPrice = sim.days.filter((d) => JSON.parse(d.stateJson).reverseReason === 'price')
  expect(byPrice.length).toBeGreaterThan(0)
  expect(firstReverse(sim)).toBe('2027-01-27')
  expect(firstReverse(sim) < firstReverse(byDefault.sim)).toBe(true)
  expect(sim.cycles.length).toBeGreaterThanOrEqual(2)
  expect(sim.stop).toBeNull()

  const realByPrice = real.logs.filter((r) => JSON.parse(r.stateJson).reverseReason === 'price')
  expect(realByPrice.map((r) => r.tradeDate)).toEqual(byPrice.map((d) => d.date))

  expectParity(sim, real)
})
