import { describe, test, expect } from 'bun:test'
import { renderDigest, renderClosed } from '../src/digest'
import { dayInfo } from '@st/calendar'
import type { Run, DayPlan, DayContext } from '@st/core'

const run: Run = { id: 1, name: 'Alpha', ticker: 'AAPL', strategyKey: 'mean-reversion', costPpm: 0, buyGapPpm: 0, sellGapPpm: 0, cutLossPpm: 0, poolCents: 100000, status: 'active' }
const ctx: DayContext = { tradeDate: '2026-11-06', lastClose: 1000000n, lastCloseDate: '2026-11-05' }

describe('digest', () => {
  test('en buy line exact', () => {
    const plan: DayPlan = {
      orders: [{ kind: 'buy_loc', bucketIndex: 0, limitPrice: 3402200n, shares: 29 }],
      skips: [],
      notices: [],
    }
    const out = renderDigest(run, plan, ctx, 'en').join('\n')
    expect(out).toContain('Buy  LOC  29 sh  @ 340.22  → bucket 1')
  })
  test('notices are worded from the catalog; a code it lacks reads as itself, on a skip line and on its own', () => {
    const unconfirmed: DayPlan = { orders: [], skips: [], notices: [{ code: 'unconfirmed', params: { count: 3, date: '2026-11-05' } }] }
    expect(renderDigest(run, unconfirmed, ctx, 'en').join('\n')).toContain('⚠️ Unconfirmed orders from 2026-11-05: 3')

    const plan: DayPlan = {
      orders: [],
      skips: [{ kind: 'sell_loc', bucketIndex: 1, limitPrice: 0n, shares: 700 }],
      notices: [{ code: 'sell-capped', params: { bucket: '1', price: 164.5 } }, { code: 'no-such-notice' }],
    }
    const lacking = renderDigest(run, plan, ctx, 'en').join('\n').split('\n')
    expect(lacking).toContain('SKIP  sell_loc  bucket 2  sell-capped')
    expect(lacking).toContain('no-such-notice')
    const lackingKo = renderDigest(run, plan, ctx, 'ko').join('\n').split('\n')
    expect(lackingKo).toContain('건너뜀  sell_loc  bucket 2  sell-capped')
    expect(lackingKo).toContain('no-such-notice')
  })
  test('the Korean lines: buy and sell, the age clauses, the stop line', () => {
    const orders: DayPlan = {
      orders: [
        { kind: 'buy_loc', bucketIndex: 0, limitPrice: 3402200n, shares: 29 },
        { kind: 'market_sell', bucketIndex: 1, limitPrice: 0n, shares: 120 },
      ],
      skips: [],
      notices: [],
    }
    const sides = renderDigest(run, orders, ctx, 'ko', { 1: 21 }).join('\n')
    expect(sides).toContain('매수')
    expect(sides).toContain('매도')

    const plan: DayPlan = {
      orders: [
        { kind: 'sell_loc', bucketIndex: 0, limitPrice: 3500000n, shares: 10, ageDays: 21 },
        { kind: 'market_sell', bucketIndex: 1, limitPrice: 0n, shares: 120, ageDays: 120 },
      ],
      skips: [],
      notices: [],
    }
    const out = renderDigest(run, plan, ctx, 'ko').join('\n')
    expect(out).toContain('→ bucket 1  (21일 경과)')
    expect(out).toContain('매도  MARKET  120 sh  bucket 2  (120일 경과 — 강제 청산)')

    const stop: DayPlan = { orders: [{ kind: 'stop_sell', bucketIndex: 0, limitPrice: 2700000n, shares: 10 }], skips: [], notices: [] }
    expect(renderDigest(run, stop, ctx, 'ko')[0]!.split('\n')).toContain('매도  STOP  10 sh  발동가 270.00  → bucket 1')
  })
  test('renderClosed names the holiday in both languages; a weekend says closed', () => {
    expect(renderClosed(dayInfo('2026-11-26'), 'en')).toContain('Thanksgiving')
    expect(renderClosed(dayInfo('2026-11-26'), 'ko')).toContain('추수감사절')
    expect(renderClosed(dayInfo('2026-12-25'), 'ko')).toContain('크리스마스')
    const s = renderClosed(dayInfo('2026-11-07'), 'en')
    expect(s).toContain('closed')
  })
  test('chunking forces >1 chunk', () => {
    const orders = Array.from({ length: 300 }, (_, i) => ({ kind: 'buy_loc' as const, bucketIndex: i % 10, limitPrice: BigInt(3000000 + i), shares: 1000 }))
    const plan: DayPlan = { orders, skips: [], notices: [] }
    const out = renderDigest(run, plan, ctx, 'en')
    expect(out.length).toBeGreaterThanOrEqual(2)
    for (const c of out) expect(c.length).toBeLessThanOrEqual(4000)
    const joined = out.join('\n')
    expect(joined).toContain('Buy  LOC  1000 sh  @ 300.00  → bucket 1')
    expect(joined).toContain('Buy  LOC  1000 sh  @ 300.01  → bucket 1')
    expect(joined).toContain('Buy  LOC  1000 sh  @ 300.0299  → bucket 10')
    for (const c of out) {
      for (const line of c.split('\n')) {
        expect(line.startsWith('Buy  LOC') || line.startsWith('Alpha') || line.startsWith('Trade date')).toBe(true)
      }
    }
  })
  test('a list sent again begins by saying that nothing changed, in both languages', () => {
    const plan: DayPlan = { orders: [], skips: [], notices: [] }
    for (const [lang, first] of [['en', 'Nothing changed. Place again only what you cancelled.'], ['ko', '바뀐 것이 없습니다. 취소한 주문만 다시 넣으세요.']] as const) {
      const plain = renderDigest(run, plan, ctx, lang)[0]!
      expect(renderDigest(run, plan, ctx, lang, undefined, true)).toEqual([`${first}\n${plain}`])
    }
  })
  test('with no close stored the trade date line is left out', () => {
    const plan: DayPlan = { orders: [], skips: [], notices: [] }
    expect(renderDigest(run, plan, { tradeDate: ctx.tradeDate }, 'en')).toEqual(['Alpha  AAPL'])
  })
  test('header appears', () => {
    const plan: DayPlan = { orders: [], skips: [], notices: [] }
    const out = renderDigest(run, plan, ctx, 'en').join('\n')
    expect(out).toContain('Alpha')
    expect(out).toContain('AAPL')
    expect(out).toContain('2026-11-06')
  })
  test('a sell line shows the age when known; the stamped ageDays wins over the ages argument', () => {
    const loc: DayPlan = {
      orders: [{ kind: 'sell_loc', bucketIndex: 2, limitPrice: 3500000n, shares: 10, ageDays: 21 }],
      skips: [],
      notices: [],
    }
    const locOut = renderDigest(run, loc, ctx, 'en').join('\n')
    expect(locOut).toContain('Sell  LOC  10 sh  @ 350.00  → bucket 3  (age 21)')

    const plan: DayPlan = {
      orders: [{ kind: 'market_sell', bucketIndex: 1, limitPrice: 0n, shares: 120, ageDays: 21 }],
      skips: [],
      notices: [],
    }
    const out = renderDigest(run, plan, ctx, 'en', { 1: 5 }).join('\n')
    expect(out).toContain('Market  SELL  120 sh  bucket 2  (age 21 — forced exit)')
  })
})

describe('digest stop line', () => {
  const planWithStops: DayPlan = {
    orders: [
      { kind: 'sell_loc', bucketIndex: 0, limitPrice: 3500000n, shares: 10 },
      { kind: 'stop_sell', bucketIndex: 0, limitPrice: 2700000n, shares: 10 },
      { kind: 'sell_loc', bucketIndex: 2, limitPrice: 3600000n, shares: 5 },
      { kind: 'stop_sell', bucketIndex: 2, limitPrice: 2800000n, shares: 5 },
    ],
    skips: [],
    notices: [],
  }

  test('stop line follows its bucket sell line (en)', () => {
    const lines = renderDigest(run, planWithStops, ctx, 'en')[0]!.split('\n')
    const sellIdx = lines.findIndex((l) => l.includes('bucket 1') && l.includes('LOC'))
    expect(lines[sellIdx]).toBe('Sell  LOC  10 sh  @ 350.00  → bucket 1')
    expect(lines[sellIdx + 1]).toBe('Sell  STOP  10 sh  trigger 270.00  → bucket 1')
    const sell2 = lines.findIndex((l) => l.includes('bucket 3') && l.includes('LOC'))
    expect(lines[sell2 + 1]).toBe('Sell  STOP  5 sh  trigger 280.00  → bucket 3')
  })
  test('stop lines stay paired with their sell lines when shuffled; one without a sell line is still rendered, market sells after it', () => {
    const shuffled: DayPlan = { ...planWithStops, orders: [planWithStops.orders[3]!, planWithStops.orders[2]!, planWithStops.orders[1]!, planWithStops.orders[0]!] }
    const paired = renderDigest(run, shuffled, ctx, 'en')[0]!.split('\n').slice(2)
    expect(paired.map((l) => l.split('→ ')[1] + ':' + l.split('  ')[1])).toEqual(['bucket 1:LOC', 'bucket 1:STOP', 'bucket 3:LOC', 'bucket 3:STOP'])

    const plan: DayPlan = {
      orders: [
        { kind: 'market_sell', bucketIndex: 1, limitPrice: 0n, shares: 7 },
        { kind: 'stop_sell', bucketIndex: 3, limitPrice: 2500000n, shares: 4 },
      ],
      skips: [],
      notices: [],
    }
    const lines = renderDigest(run, plan, ctx, 'en')[0]!.split('\n').slice(2)
    expect(lines).toEqual(['Sell  STOP  4 sh  trigger 250.00  → bucket 4', 'Market  SELL  7 sh  bucket 2'])
  })
  test('cut-loss-immediate notice is rendered from the catalog', () => {
    const plan = { ...planWithStops, notices: [{ code: 'cut-loss-immediate', params: { n: 2 } }] }
    const en = renderDigest(run, plan, ctx, 'en')[0]!.split('\n')
    expect(en.at(-1)).toBe('⚠️ 2 stop trigger(s) already at or above the last close — the stop may fire as soon as it is placed')
    expect(en.join('\n')).not.toContain('cut-loss-immediate')
    const ko = renderDigest(run, plan, ctx, 'ko')[0]!.split('\n')
    expect(ko.at(-1)).toBe('⚠️ 손절 발동가 2건이 이미 최근 종가 이상입니다 — 주문하자마자 체결될 수 있습니다')
  })
})
