import { describe, test, expect } from 'bun:test'
import { runMorningPipeline } from '../src/pipeline/day'
import { sendVrNoticeOnce } from '../src/pipeline/vr-day-notices'
import { buy, cycle1, openCycle, setup } from './vr-day-fixture'
import { deferred, tick } from './deferred'

describe('VR day notices: claim, send outside the lock', () => {
  test('two morning runs racing on a cycle message send it once, and the send is not under the run lock', async () => {
    const { promise: gate, release } = deferred()
    const sentTexts: string[] = []
    const { f, deps, vrId } = await setup({ send: async (_c, text) => { await gate; sentTexts.push(text) } })
    await openCycle(f, cycle1(vrId))
    await buy(f, vrId, 100, 500_000n, '2026-11-20')
    const first = runMorningPipeline(deps)
    const second = runMorningPipeline(deps)
    await tick(0)
    await tick(0)
    release()
    await Promise.all([first, second])
    expect(f.vr.cycles).toHaveLength(2)
    expect(sentTexts.filter((x) => x.includes('VR cycle 2'))).toHaveLength(1)
    expect(await f.repos.vrDayNoticeRepo.has(vrId, '2026-12-07', 'vr-cycle')).toBe(true)
  })

  test('a send that is blocked does not hold the run lock: another notice of the run goes through meanwhile', async () => {
    const { promise: gate, release } = deferred()
    const { deps, vrId } = await setup({ send: async (_c, text) => { if (text === 'slow') await gate } })
    const slow = sendVrNoticeOnce(deps, vrId, '2026-12-07', 'vr-held', 'slow')
    await tick(0)
    const other = await Promise.race([
      sendVrNoticeOnce(deps, vrId, '2026-12-07', 'vr-cycle', 'quick'),
      new Promise<string>((resolve) => setTimeout(() => resolve('blocked'), 50)),
    ])
    release()
    expect(other).toBe(true)
    expect(await slow).toBe(true)
  })

  test('the answer says whether a copy was recorded, forced or not', async () => {
    const { f, deps, vrId } = await setup()
    const insert = f.repos.notificationRepo.insert
    f.repos.notificationRepo.insert = async () => { throw new Error('db down') }
    expect(await sendVrNoticeOnce(deps, vrId, '2026-12-07', 'vr-cycle', 'x', true)).toBe(false)
    expect(await sendVrNoticeOnce(deps, vrId, '2026-12-07', 'vr-cycle', 'x')).toBe(false)
    expect(await f.repos.vrDayNoticeRepo.has(vrId, '2026-12-07', 'vr-cycle')).toBe(false)
    f.repos.notificationRepo.insert = insert
    expect(await sendVrNoticeOnce(deps, vrId, '2026-12-07', 'vr-cycle', 'x')).toBe(true)
    expect(await sendVrNoticeOnce(deps, vrId, '2026-12-07', 'vr-cycle', 'x')).toBe(false)
  })
})
