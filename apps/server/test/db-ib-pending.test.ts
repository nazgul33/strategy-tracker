import { describe, test, expect, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import type { NewIbPending } from '../src/domain/ib/repo-types'
import { ibPendingRepoCases } from './ib-pending-repo-cases'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: IB pending fills', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`
  const newRun = () => {
    const u = uniq()
    return repos.ibRunRepo.create({
      ticker: 'P' + u.slice(-10), name: 'ib-pending-' + u, costPpm: 25, startDate: '2026-11-02',
      splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
    })
  }
  const newCapture = async (runId: number) => (await repos.captureRepo.insert({ runId, chatId: 'c', imageHash: 'h' + uniq(), status: 'parsed' })).id!
  const row = (runId: number, captureId: number, over: Partial<NewIbPending> = {}): NewIbPending =>
    ({ runId, captureId, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null, ...over })

  ibPendingRepoCases('real ibPendingRepo', async () => ({ repos, run: newRun, capture: newCapture }))

  test('insertMany stores every column as the repository reads it back: bigints, no extra keys, the stored moments', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap, { fee: 7, dupPrice: 444_000n, orderPrice: 443_900n })]) as [number]
    const got = (await repos.ibPendingRepo.get(run, id))!
    expect(typeof got.price).toBe('bigint')
    expect(typeof got.orderPrice).toBe('bigint')
    expect(typeof got.dupPrice).toBe('bigint')
    expect(typeof got.detectedPrice).toBe('bigint')
    expect(Object.keys(got).sort()).toEqual([
      'captureId', 'createdAt', 'dateRead', 'detectedAt', 'detectedFee', 'detectedFilledOn', 'detectedPrice', 'detectedShares', 'detectedSide',
      'dupPrice', 'fee', 'filledOn', 'id', 'orderKind', 'orderPrice', 'price', 'runId', 'shares', 'side', 'status',
    ])
    expect(got.createdAt).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)
    expect(got.detectedAt).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)
  })

  test('the answer ib is accepted by capture_choices', async () => {
    const id = await repos.captureChoiceRepo.park({ chatId: 'ib-' + uniq(), messageId: 1, pinnedRunId: null, image: { base64: 'QUJD', mime: 'image/png' }, receivedOn: '2026-11-30' })
    expect(await repos.captureChoiceRepo.answer(id, 'ib', new Date('2000-01-01T00:00:00Z'))).toBe(true)
    expect((await repos.captureChoiceRepo.get(id))!.answer).toBe('ib')
  })
})
