import { describe, expect, test } from 'bun:test'
import type { IbHoldEvidence, IbSplitTrigger } from '../src/domain/ib/repo-types'
import { makeIbAfterSplit } from '../src/wire/ib-after-split'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'

const FRI = '2026-12-04'
const THU = '2026-12-03'
const AT_09_40 = () => new Date(`${IB_TODAY}T14:40:00Z`) // winter: New York is UTC-5
const AT_16_30 = () => new Date(`${IB_TODAY}T21:30:00Z`)
const REPLACE = 'These replace the orders sent earlier today.'

/** A run holding 10 shares since THU, held `split-suspected` since today, with a `morning` row of today whose orders were sent at 04:30. */
async function heldAndSent(trigger: IbSplitTrigger, now: () => Date = AT_09_40, ordersJson = '[]') {
  const s = await ibDaySetup({}, { premarket: 'absent' })
  s.f.ib.cycles[0]!.startDate = THU
  await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, THU)
  await seedCloses(s.f, 'TQQQ', [[THU, 1_000_000n], [FRI, 1_000_000n], [IB_PREV, 1_000_000n]])
  await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', 'split-suspected')
  const evidence: IbHoldEvidence = { splitTrigger: trigger, priceBefore: 1_000_000n, priceAfter: 500_000n }
  await s.f.repos.ibHoldRepo.insert({ runId: s.runId, fromDate: IB_TODAY, toDate: null, reason: 'split-suspected', ...evidence })
  await s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: IB_TODAY, kind: 'morning', stateJson: '{"cycleSeq":1,"provisional":true}', ordersJson, explainJson: '[]', engineVersion: 5 })
  const after = makeIbAfterSplit({ repos: s.f.repos, allowedChatIds: ['c1'], send: s.deps.send, lang: 'en', today: () => IB_TODAY, now })
  return { ...s, after }
}
const kinds = (s: Awaited<ReturnType<typeof heldAndSent>>) => s.f.ib.logs.map((l) => l.kind)

describe('a recorded split releases a run held today whose orders were already sent', () => {
  test('a premarket hold raised today is sent the day\'s orders although a morning row exists: one resend row and one message with the replace line', async () => {
    const restore = silence()
    try {
      const s = await heldAndSent('premarket')
      await s.after({ ticker: 'TQQQ', effectiveOn: IB_TODAY })
      expect(await s.f.repos.ibRunRepo.get(s.runId)).toMatchObject({ status: 'active', holdReason: null })
      expect(kinds(s)).toEqual(['morning', 'resend'])
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain(`Infinite Buying orders for ${IB_TODAY}`)
      expect(s.sent[0]!.split('\n')).toContain(REPLACE)
    } finally {
      restore()
    }
  })

  test('a premarket hold whose new orders equal the ones sent still gets them: one resend row, one message without the replace line, and nothing on a second record', async () => {
    const restore = silence()
    try {
      const twin = await heldAndSent('premarket')
      await twin.after({ ticker: 'TQQQ', effectiveOn: IB_TODAY })
      const same = twin.f.ib.logs[1]!.ordersJson

      const s = await heldAndSent('premarket', AT_09_40, same)
      await s.after({ ticker: 'TQQQ', effectiveOn: IB_TODAY })
      expect(kinds(s)).toEqual(['morning', 'resend'])
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain(`Infinite Buying orders for ${IB_TODAY}`)
      expect(s.sent[0]!.split('\n')).not.toContain(REPLACE)

      await s.after({ ticker: 'TQQQ', effectiveOn: IB_TODAY })
      expect(kinds(s)).toEqual(['morning', 'resend'])
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a premarket hold released after 16:00 sends nothing: the order day is tomorrow', async () => {
    const restore = silence()
    try {
      const s = await heldAndSent('premarket', AT_16_30)
      await s.after({ ticker: 'TQQQ', effectiveOn: IB_TODAY })
      expect(await s.f.repos.ibRunRepo.get(s.runId)).toMatchObject({ status: 'active', holdReason: null })
      expect(kinds(s)).toEqual(['morning'])
      expect(s.sent).toHaveLength(0)
    } finally {
      restore()
    }
  })

  test('a closes hold raised today with a sent row today is released and nothing is sent (the rule for the other triggers is kept)', async () => {
    const restore = silence()
    try {
      const s = await heldAndSent('closes')
      await s.after({ ticker: 'TQQQ', effectiveOn: IB_PREV })
      expect(await s.f.repos.ibRunRepo.get(s.runId)).toMatchObject({ status: 'active', holdReason: null })
      expect(kinds(s)).toEqual(['morning'])
      expect(s.sent).toHaveLength(0)
    } finally {
      restore()
    }
  })
})
