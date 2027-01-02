import { describe, expect, test } from 'bun:test'
import { runIbMorning } from '../src/pipeline/ib-day'
import { makeIbActions } from '../src/wire/ib-actions'
import { AT_09_40, waiting, type Setup } from './ib-expected-split-fixture'
import { IB_TODAY, silence } from './ib-day-fixture'
import { noHooks } from './no-hooks'

const PRE = 1_010_000n

/** A run the 07:00 pass skipped for the split the calendar lists, the provider's record of it stored, and the actions with no pre-market fetch. */
async function skippedWithRecord() {
  const s: Setup = await waiting({ premarket: PRE })
  expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
  await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, [])
  const order: string[] = []
  const actions = makeIbActions({
    splitHooks: noHooks,
    repos: s.f.repos, allowedChatIds: ['c1'], lang: 'en', today: () => IB_TODAY, now: AT_09_40,
    send: async (_chatId, text) => { order.push(text); s.sent.push(text) },
  })
  return { s, order, press: (day = IB_TODAY) => actions.onIbAction('c1', `ib:s:${s.runId}:${day}`) }
}

describe('the Telegram split answer on a skipped morning', () => {
  test('sends the orders after the reply', async () => {
    const restore = silence()
    try {
      const { s, order, press } = await skippedWithRecord()
      await press()
      expect(order).toHaveLength(2)
      expect(order[0]).toBe(`Tq  TQQQ — The 2-for-1 split of ${IB_TODAY} is booked as assumed. No figure changes.`)
      expect(order[1]).toContain(`Infinite Buying orders for ${IB_TODAY}`)
      expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['skipped', 'morning'])
      expect(s.f.ib.corrections).toMatchObject([{ kind: 'split', effectiveOn: IB_TODAY }])
    } finally {
      restore()
    }
  })

  test('a refused answer sends nothing', async () => {
    const restore = silence()
    try {
      const { s, order, press } = await skippedWithRecord()
      await press('2026-12-07')
      expect(order).toEqual(['There is no such split to answer any more.'])
      await press()
      await press()
      expect(order).toHaveLength(4)
      expect(order[3]).toBe('That split is already answered.')
      expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['skipped', 'morning'])
    } finally {
      restore()
    }
  })
})
