import { describe, test, expect, spyOn } from 'bun:test'
import { runMorningPipeline } from '../src/pipeline/day'
import { sendVrNoticeOnce } from '../src/pipeline/vr-day-notices'
import { buy, cycle1, openCycle, setup, waitingFill } from './vr-day-fixture'

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('VR day notices: claim, send outside the lock, drop when nothing was recorded', () => {
  test('two morning runs racing on a cycle message send it once, and the send is not under the run lock', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const sentTexts: string[] = []
    const { f, deps, vrId } = await setup({ send: async (_c, text) => { await gate; sentTexts.push(text) } })
    await openCycle(f, cycle1(vrId))
    await buy(f, vrId, 100, 500_000n, '2026-11-20')
    const first = runMorningPipeline(deps)
    const second = runMorningPipeline(deps)
    await tick()
    await tick()
    release()
    await Promise.all([first, second])
    expect(f.vr.cycles).toHaveLength(2)
    expect(sentTexts.filter((x) => x.includes('VR cycle 2'))).toHaveLength(1)
    expect(await f.repos.vrDayNoticeRepo.has(vrId, '2026-12-07', 'vr-cycle')).toBe(true)
  })

  test('a send that is blocked does not hold the run lock: another notice of the run goes through meanwhile', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const { deps, vrId } = await setup({ send: async (_c, text) => { if (text === 'slow') await gate } })
    const slow = sendVrNoticeOnce(deps, vrId, '2026-12-07', 'vr-held', 'slow')
    await tick()
    const other = await Promise.race([
      sendVrNoticeOnce(deps, vrId, '2026-12-07', 'vr-split-held', 'quick'),
      new Promise<string>((resolve) => setTimeout(() => resolve('blocked'), 50)),
    ])
    release()
    expect(other).toBe(true)
    expect(await slow).toBe(true)
  })

  test('a notice that recorded nothing leaves no row, and the next run sends it', async () => {
    const { f, deps, sent, vrId } = await setup()
    await openCycle(f, cycle1(vrId))
    await buy(f, vrId, 100, 500_000n, '2026-11-20')
    await waitingFill(f, vrId, 2)
    const insert = f.repos.notificationRepo.insert
    f.repos.notificationRepo.insert = async () => { throw new Error('db down') }
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await runMorningPipeline(deps)
    } finally {
      errors.mockRestore()
      f.repos.notificationRepo.insert = insert
    }
    expect(await f.repos.vrDayNoticeRepo.has(vrId, '2026-12-07', 'vr-held')).toBe(false)
    await runMorningPipeline(deps)
    expect(sent.filter((x) => x.includes('screenshot fills waiting'))).toHaveLength(2)
    expect(await f.repos.vrDayNoticeRepo.has(vrId, '2026-12-07', 'vr-held')).toBe(true)
    await runMorningPipeline(deps)
    expect(sent.filter((x) => x.includes('screenshot fills waiting'))).toHaveLength(2)
  })

  test('a cycle message that recorded nothing leaves no row, and the next run sends it', async () => {
    const { f, deps, sent, vrId } = await setup()
    await openCycle(f, cycle1(vrId))
    await buy(f, vrId, 100, 500_000n, '2026-11-20')
    const insert = f.repos.notificationRepo.insert
    f.repos.notificationRepo.insert = async () => { throw new Error('db down') }
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await runMorningPipeline(deps)
    } finally {
      errors.mockRestore()
      f.repos.notificationRepo.insert = insert
    }
    expect(f.vr.cycles).toHaveLength(2)
    expect(await f.repos.vrDayNoticeRepo.has(vrId, '2026-12-07', 'vr-cycle')).toBe(false)
    await runMorningPipeline(deps)
    expect(sent.filter((x) => x.includes('VR cycle 2'))).toHaveLength(2)
    expect(await f.repos.vrDayNoticeRepo.has(vrId, '2026-12-07', 'vr-cycle')).toBe(true)
    await runMorningPipeline(deps)
    expect(sent.filter((x) => x.includes('VR cycle 2'))).toHaveLength(2)
  })

  test('drop removes the row of one (run, day, kind) and nothing else', async () => {
    const { f, vrId } = await setup()
    const n = f.repos.vrDayNoticeRepo
    await n.put(vrId, '2026-12-07', 'vr-held')
    await n.put(vrId, '2026-12-07', 'vr-split-held')
    await n.drop(vrId, '2026-12-07', 'vr-held')
    await n.drop(vrId, '2026-12-07', 'vr-held')
    expect(await n.has(vrId, '2026-12-07', 'vr-held')).toBe(false)
    expect(await n.has(vrId, '2026-12-07', 'vr-split-held')).toBe(true)
  })
})
