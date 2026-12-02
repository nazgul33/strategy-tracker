import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'
import type { Db } from '../src/db/db-type'
import { simCycle, simDay, simHead, simRepoCases } from './ib-sim-repo-cases'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('ib sim repository (real repos)', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  const made: number[] = []
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })
  afterAll(async () => {
    for (const id of made) await repos.ibSimRepo.remove(id)
  })

  simRepoCases(async () => ({
    ...repos.ibSimRepo,
    async insert(...args: Parameters<typeof repos.ibSimRepo.insert>) {
      const id = await repos.ibSimRepo.insert(...args)
      made.push(id)
      return id
    },
  }))

  test('a failing insert leaves nothing behind', async () => {
    const before = await repos.ibSimRepo.list()
    await expect(repos.ibSimRepo.insert(simHead(), [simCycle(1)], [simDay(1, 3), simDay(1, 3)])).rejects.toThrow()
    const after = await repos.ibSimRepo.list()
    expect(after).toEqual(before)
    const maxId = Math.max(0, ...before.map((r) => r.id))
    const orphans = (await db.select().from(s.ibSimCycles)).filter((c) => c.simId > maxId)
    expect(orphans).toEqual([])
    expect((await db.select().from(s.ibSimDays)).filter((d) => d.simId > maxId)).toEqual([])
  })
})
