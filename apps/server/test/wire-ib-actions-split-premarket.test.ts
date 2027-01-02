import { describe, expect, test } from 'bun:test'
import { runIbMorning } from '../src/pipeline/ib-day'
import { makeIbActions } from '../src/wire/ib-actions'
import { AT_09_40, waiting } from './ib-expected-split-fixture'
import { IB_TODAY, silence, priceOfToday } from './ib-day-fixture'
import { noHooks } from './no-hooks'

const PRE = 1_010_000n

/** A run the 07:00 pass skipped for the split the calendar lists with no price stored, its record stored, and the actions with `fetch` as the pre-market fetch. */
async function skippedWithoutPrice(fetch: ((ticker: string, date: string) => Promise<ReturnType<typeof priceOfToday> | null>) | undefined) {
  const s = await waiting({ premarket: 'absent' })
  expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
  expect(await s.f.repos.ibRefPriceRepo.get('TQQQ', IB_TODAY)).toBeNull()
  await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, [])
  const texts: string[] = []
  const actions = makeIbActions({
    splitHooks: noHooks,
    repos: s.f.repos, allowedChatIds: ['c1'], lang: 'en', today: () => IB_TODAY, now: AT_09_40,
    send: async (_chatId, text) => { texts.push(text) },
    ...(fetch === undefined ? {} : { fetchPriceOfToday: fetch }),
  })
  return { s, texts, press: () => actions.onIbAction('c1', `ib:s:${s.runId}:${IB_TODAY}`) }
}

describe('the Telegram split answer stores the day\'s reference like the web answer', () => {
  test('with a pre-market fetch that answers, the price is stored and the orders are final', async () => {
    const restore = silence()
    try {
      const calls: [string, string][] = []
      const { s, texts, press } = await skippedWithoutPrice(async (ticker, date) => { calls.push([ticker, date]); return priceOfToday(PRE, date) })
      await press()
      expect(calls).toEqual([['TQQQ', IB_TODAY]])
      expect(await s.f.repos.ibRefPriceRepo.get('TQQQ', IB_TODAY)).toMatchObject({ price: PRE, source: 'premarket' })
      expect(texts.at(-1)).toContain(`Infinite Buying orders for ${IB_TODAY}`)
      expect(JSON.parse(s.f.ib.logs.at(-1)!.stateJson)).toMatchObject({ provisional: false })
    } finally {
      restore()
    }
  })

  test('with no fetch wired nothing is stored and no orders go out', async () => {
    const restore = silence()
    try {
      const { s, press } = await skippedWithoutPrice(undefined)
      await press()
      expect(await s.f.repos.ibRefPriceRepo.get('TQQQ', IB_TODAY)).toBeNull()
      expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['skipped'])
    } finally {
      restore()
    }
  })
})
