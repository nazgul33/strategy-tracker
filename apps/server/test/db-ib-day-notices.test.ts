import { test, expect, beforeAll } from 'bun:test'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'

describeIf('db integration: infinite buying day notices', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  const runId = () => Math.floor(Math.random() * 1_000_000_000) + 1

  test('has is false until put, a second put is no error, and another kind, day or run is separate', async () => {
    const a = runId()
    const repo = repos.ibDayNoticeRepo
    expect(await repo.has(a, '2026-12-03', 'take-profit')).toBe(false)
    await repo.put(a, '2026-12-03', 'take-profit')
    expect(await repo.has(a, '2026-12-03', 'take-profit')).toBe(true)
    await repo.put(a, '2026-12-03', 'take-profit')
    expect(await repo.has(a, '2026-12-03', 'take-profit')).toBe(true)
    expect(await repo.has(a, '2026-12-03', 'settle-waiting')).toBe(false)
    expect(await repo.has(a, '2026-12-04', 'take-profit')).toBe(false)
    expect(await repo.has(a + 1, '2026-12-03', 'take-profit')).toBe(false)
    await repo.put(a, '2026-12-03', 'settle-waiting')
    expect(await repo.has(a, '2026-12-03', 'settle-waiting')).toBe(true)
  })

  test('remove forgets a mark; a missing one is no error', async () => {
    const a = runId()
    const repo = repos.ibDayNoticeRepo
    await repo.put(a, '2026-12-03', 'take-profit')
    await repo.put(a, '2026-12-03', 'settle-waiting')
    await repo.remove(a, '2026-12-03', 'take-profit')
    expect(await repo.has(a, '2026-12-03', 'take-profit')).toBe(false)
    expect(await repo.has(a, '2026-12-03', 'settle-waiting')).toBe(true)
    await repo.remove(a, '2026-12-03', 'take-profit')
    expect(await repo.has(a, '2026-12-03', 'take-profit')).toBe(false)
  })

  test('a mark holds the price it was put with, a second put keeps the first, and a mark put without one reads null', async () => {
    const a = runId()
    const repo = repos.ibDayNoticeRepo
    expect(await repo.get(a, '2026-12-03', 'take-profit')).toBeNull()
    await repo.put(a, '2026-12-03', 'take-profit', 521_000n)
    await repo.put(a, '2026-12-03', 'take-profit', 530_000n)
    expect(await repo.get(a, '2026-12-03', 'take-profit')).toEqual({ price: 521_000n })
    await repo.put(a, '2026-12-03', 'settle-waiting')
    expect(await repo.get(a, '2026-12-03', 'settle-waiting')).toEqual({ price: null })
  })

  test('the old-price mark is stored with its price', async () => {
    const a = runId()
    await repos.ibDayNoticeRepo.put(a, '2026-12-03', 'old-price', 1_201_000n)
    expect(await repos.ibDayNoticeRepo.get(a, '2026-12-03', 'old-price')).toEqual({ price: 1_201_000n })
  })

  test('a kind that is not one of the two is refused', async () => {
    const unknown = 'nope' as 'take-profit'
    await expect(repos.ibDayNoticeRepo.put(runId(), '2026-12-03', unknown)).rejects.toThrow()
  })
})
