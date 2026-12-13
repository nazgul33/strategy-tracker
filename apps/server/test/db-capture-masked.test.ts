import { describe, test, expect, beforeAll } from 'bun:test'
import { eq } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import type { Db } from '../src/db/db-type'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('the masked flag of a parked photo and of a capture', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

  test('a parked photo keeps whether a band was applied: true, false, or null for one parked unchecked', async () => {
    const chatId = `mask-${uniq()}`
    const park = (masked?: boolean | null) => repos.captureChoiceRepo.park({
      chatId, messageId: 1, pinnedRunId: null, image: { base64: 'QUJD', mime: 'image/png' }, receivedOn: '2026-12-13', ...(masked === undefined ? {} : { masked }),
    })
    const [band, none, unchecked, explicit] = [await park(true), await park(false), await park(), await park(null)]
    const read = async (id: number) => (await repos.captureChoiceRepo.get(id))!.masked
    expect([await read(band!), await read(none!), await read(unchecked!), await read(explicit!)]).toEqual([true, false, null, null])
  })

  test('a parked photo keeps the hash of the photo as it arrived', async () => {
    const chatId = `mask-${uniq()}`
    const park = (imageHash?: string | null) => repos.captureChoiceRepo.park({
      chatId, messageId: 1, pinnedRunId: null, image: { base64: 'QUJD', mime: 'image/png' }, receivedOn: '2026-12-13', ...(imageHash === undefined ? {} : { imageHash }),
    })
    const [kept, left] = [await park('a'.repeat(64)), await park()]
    expect([(await repos.captureChoiceRepo.get(kept))!.imageHash, (await repos.captureChoiceRepo.get(left))!.imageHash]).toEqual(['a'.repeat(64), null])
  })

  test('a capture is inserted masked or not, and a plain insert is not masked', async () => {
    const run = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: `MK${uniq()}`.slice(0, 12), name: `mask-${uniq()}`, poolCents: 1000, costPpm: 10 })
    const hash = `h-${uniq()}`
    await repos.captureRepo.insert({ runId: run, chatId: null, imageHash: hash, status: 'parsed', masked: true })
    await repos.captureRepo.insert({ runId: run, chatId: null, imageHash: `${hash}-plain`, status: 'parsed' })
    const rows = await db.select({ hash: s.captures.imageHash, masked: s.captures.masked }).from(s.captures).where(eq(s.captures.runId, run))
    expect(Object.fromEntries(rows.map((r) => [r.hash, r.masked]))).toEqual({ [hash]: true, [`${hash}-plain`]: false })
  })
})
