import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import type { IbDayNoticeRepo } from '../src/domain/ib/repo-types'
import { withRunLock } from '../src/domain/run-lock'
import { tellSplitFraction, type IbFractionMove } from '../src/wire/ib-split-fraction'
import { order } from './ib-assumed-fixture'
import { REACHED, TP_PRICE, WED, setup } from './ib-after-candles-fixture'
import { IB_PREV, ibFill, seedCloses } from './ib-day-fixture'
import { premarketSetup } from './ib-premarket-fixture'

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
beforeEach(() => { errors = spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => errors.mockRestore())

/**
 * Wraps `repo.put` so that it records, for each call, whether the run's lock was held by its caller: a lock taker queued from inside the call
 * runs at once when the lock is free and only after the call returns when it is held.
 */
function probePut(repo: IbDayNoticeRepo): boolean[] {
  const held: boolean[] = []
  const put = repo.put.bind(repo)
  repo.put = async (runId, day, kind) => {
    let ran = false
    void withRunLock(runId, async () => { ran = true })
    await new Promise<void>((r) => setTimeout(r, 0))
    held.push(!ran)
    return put(runId, day, kind)
  }
  return held
}

test('the settle-waiting mark is written under the run lock (#251.7)', async () => {
  const t = await setup({ tuesday: [order('sell', 'limit', 'take-profit', TP_PRICE, 100)] })
  await t.sentAt(WED, '04:30', [order('buy', 'loc', 'main', 310_000n, 12)])
  t.candle('2026-12-08', '17:30', 'post', REACHED)
  const held = probePut(t.f.repos.ibDayNoticeRepo)
  expect(await t.step()).toBe(1)
  expect(held).toEqual([true])
})

test('the split-fraction mark is written under the run lock (#251.7)', async () => {
  const s = await premarketSetup()
  await seedCloses(s.f, 'TQQQ', [['2026-12-04', 1_000_000n], [IB_PREV, 800_000n]])
  await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-04')
  const held = probePut(s.f.repos.ibDayNoticeRepo)
  const env = {
    repos: s.f.repos, today: s.deps.today, now: s.deps.now,
    notify: { allowedChatIds: s.deps.allowedChatIds, send: s.deps.send, notificationRepo: s.deps.repos.notificationRepo }, lang: 'en' as const,
  }
  const move: IbFractionMove = { before: 1_000_000n, after: 800_000n, from: '2026-12-04', day: IB_PREV }
  expect(await tellSplitFraction(env, 'TQQQ', await s.f.repos.ibRunRepo.list(), move)).toBe(true)
  expect(held).toEqual([true])
})
