import { describe, test, expect, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db settingsRepo', () => {
  let repo: ReturnType<typeof getRepos>['settingsRepo']
  const mark = `sr${Date.now() % 1_000_000}x${process.pid}`
  const k = (n: string) => `${mark}.${n}`
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repo = getRepos(db).settingsRepo
  })

  test('remove deletes the row, and a key with no row is no error', async () => {
    await repo.set(k('a'), 'one')
    expect((await repo.getAll())[k('a')]).toBe('one')
    await repo.remove(k('a'))
    expect(await repo.getAll()).not.toHaveProperty(k('a'))
    await repo.remove(k('a'))
  })

  test('setMany writes and deletes in one transaction', async () => {
    await repo.set(k('gone'), 'x')
    await repo.setMany({ [k('b')]: '1', [k('c')]: '2' }, [k('gone')])
    const all = await repo.getAll()
    expect(all[k('b')]).toBe('1')
    expect(all[k('c')]).toBe('2')
    expect(all).not.toHaveProperty(k('gone'))
    await repo.setMany({ [k('b')]: '3' })
    expect((await repo.getAll())[k('b')]).toBe('3')
  })

  test('a failing write stores and deletes nothing', async () => {
    await repo.set(k('keep'), 'before')
    const tooLong = `${mark}.${'x'.repeat(80)}`
    await expect(repo.setMany({ [k('first')]: 'new', [k('keep')]: 'after', [tooLong]: 'boom' }, [k('keep')])).rejects.toThrow()
    const all = await repo.getAll()
    expect(all).not.toHaveProperty(k('first'))
    expect(all[k('keep')]).toBe('before')
  })
})
