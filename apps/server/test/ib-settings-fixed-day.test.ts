import { describe, expect, test } from 'bun:test'
import { dayChange } from '../src/domain/ib/day-change'
import { splitOrders } from '../src/domain/ib/day-plan'
import { takeBackReverseChange } from '../src/domain/ib/reverse-take-back'
import { patchIbSettings, setIbStatus } from '../src/domain/ib/runs'
import { checkIbSettings } from '../src/domain/ib/settings-check'
import { parseIbSettingsPatch } from '../src/domain/ib/settings-parse'
import { runIbMorning } from '../src/pipeline/ib-day'
import { DAY_ORDERS } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, ibFill } from './ib-day-fixture'
import { resumeIb } from './ib-held-fixture'
import { fixedDay, holdingDay, insertLimitOnly, insertSentDay } from './ib-plan-fixture'

const NEXT = '2026-12-09'
const CHANGED = 'no longer match the books'
const REVERSE = { reverseAboveTenths: 100 }
const LIMIT = splitOrders(DAY_ORDERS).limit

describe('a reverse change and the day\'s fixed parts', () => {
  test('with the close part fixed a reverse change starts the next trading day, chosen "now" or not', async () => {
    for (const choice of ['order-day', 'next-day', undefined] as const) {
      const { f, runId, plans } = await holdingDay()
      await insertSentDay(f.repos, { runId, tradeDate: IB_TODAY, orders: DAY_ORDERS })
      expect((await patchIbSettings(runId, REVERSE, plans, choice))!.changeOn).toBe(NEXT)
      expect(f.ib.reverseChanges.map((r) => r.effectiveOn)).toEqual([NEXT])
    }
  })

  test('with no part, or only the limit part, "now" is today', async () => {
    const none = await holdingDay()
    expect((await patchIbSettings(none.runId, REVERSE, none.plans, 'order-day'))!.changeOn).toBe(IB_TODAY)

    const limit = await holdingDay()
    expect(LIMIT).toHaveLength(1)
    await insertLimitOnly(limit.f.repos, { runId: limit.runId, tradeDate: IB_TODAY, limit: LIMIT })
    expect((await patchIbSettings(limit.runId, REVERSE, limit.plans, 'order-day'))!.changeOn).toBe(IB_TODAY)
  })

  test('a day with only the limit part and a cancel mark counts as fixed: the change starts the next trading day', async () => {
    const { f, run, runId, plans } = await holdingDay()
    await insertLimitOnly(f.repos, { runId, tradeDate: IB_TODAY, limit: LIMIT })
    await setIbStatus(run, 'paused', plans)
    expect(f.ib.cancels).toHaveLength(1)
    expect((await patchIbSettings(runId, REVERSE, plans, 'order-day'))!.changeOn).toBe(NEXT)
    const proposal = parseIbSettingsPatch(REVERSE, (await f.repos.ibRunRepo.get(runId))!).settings
    expect(await checkIbSettings(run, proposal, undefined, plans)).toMatchObject({ date: NEXT, closeFixed: true, deferrable: false })
  })

  test('a cancelled day is a blocked plan: after a same-day resume no choice is honoured', async () => {
    const { f, run, runId, plans } = await fixedDay()
    await setIbStatus(run, 'paused', plans)
    await resumeIb(f.repos, runId, plans.now)
    expect(await patchIbSettings(runId, REVERSE, plans, 'order-day')).toEqual({ honoured: false, changeOn: NEXT })
  })

  test('the check answers no flip on a cancelled day of a resumed run', async () => {
    // 175 shares at 10.00 are T 17.500 of the 20 splits, so a threshold of 17.4 flips the mode.
    const checked = async (cancel: boolean) => {
      const day = await holdingDay()
      await ibFill(day.f, day.runId, 'buy', 165, 100_000n, IB_PREV)
      await runIbMorning(day.deps, { kind: 'early' })
      if (cancel) {
        await setIbStatus(day.run, 'paused', day.plans)
        await resumeIb(day.f.repos, day.runId, day.plans.now)
      }
      const proposal = parseIbSettingsPatch({ reverseAboveTenths: 174 }, day.run).settings
      return checkIbSettings(day.run, proposal, undefined, day.plans)
    }
    expect(await checked(false)).toMatchObject({ flip: 'enters', date: NEXT, closeFixed: true })
    expect(await checked(true)).toMatchObject({ flip: null, date: NEXT, closeFixed: true })
  })

  test('the check judges the day the change would apply from and offers no choice for a fixed day', async () => {
    const { run, plans } = await fixedDay()
    const proposal = parseIbSettingsPatch(REVERSE, run).settings
    // The holding day is below a threshold of 10.0, so only a fee or a price could flip it; the date and the offer are what is asked here.
    expect(await checkIbSettings(run, proposal, undefined, plans)).toMatchObject({ date: NEXT, closeFixed: true, deferrable: false })
  })

  test('the check of a day with no part judges today', async () => {
    const { run, plans } = await holdingDay()
    const proposal = parseIbSettingsPatch(REVERSE, run).settings
    expect(await checkIbSettings(run, proposal, undefined, plans)).toMatchObject({ date: IB_TODAY, closeFixed: false })
  })

  test('another setting saved at 07:00 shapes the next morning and raises the notice today', async () => {
    const { f, runId, req, sent, at } = await fixedDay()
    at('07:00')
    const before = structuredClone(f.ib.plans)
    expect(await req('POST', `/api/ib/runs/${runId}/settings`, { ladderMaxRows: 2 })).toEqual({ status: 200, body: { orders: 'differ' } })
    expect(f.ib.plans).toEqual(before)
    expect(sent.filter((s) => s.includes(CHANGED))).toHaveLength(1)
  })

  test('a save that leaves today\'s orders as they are answers that nothing was done about them', async () => {
    const { runId, req, sent, at } = await fixedDay()
    at('07:00')
    expect(await req('POST', `/api/ib/runs/${runId}/settings`, { compounding: true })).toEqual({ status: 200, body: { orders: null } })
    expect(sent.filter((s) => s.includes(CHANGED))).toEqual([])
  })

  test('the same save chosen "now" answers that the sent orders differ', async () => {
    const { f, runId, req, at } = await fixedDay()
    at('07:00')
    const before = structuredClone(f.ib.plans)
    expect(await req('POST', `/api/ib/runs/${runId}/settings`, { ladderMaxRows: 2, reverseFrom: 'now' }))
      .toEqual({ status: 200, body: { orders: 'differ' } })
    expect(f.ib.plans).toEqual(before)
  })

  test('a reverse change taken back after the fix leaves today as sent', async () => {
    const { f, run, runId, plans } = await fixedDay()
    await patchIbSettings(runId, REVERSE, plans)
    await takeBackReverseChange(run, NEXT, plans)
    expect(f.ib.reverseChanges).toEqual([])
    expect(await dayChange(run, plans)).toBeNull()
  })
})
