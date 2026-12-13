import { describe, test, expect, beforeAll } from 'bun:test'
import { sql } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getVisionRecordRepos } from '../src/db/repos-vision-records'
import type { NewCaptureRead, NewVisionCall } from '../src/domain/vision-records-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: vision calls, reads and decisions', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  let repos: ReturnType<typeof getVisionRecordRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getVisionRecordRepos(db)
  })

  let seq = 0
  const uniq = () => 1_000_000 + Date.now() % 1_000_000 * 100 + seq++
  const call = (over: Partial<NewVisionCall> = {}): NewVisionCall => ({
    source: 'telegram', purpose: 'read', strategy: 'mr', runId: 7, model: 'm-1', promptVersion: 'abcdef012345', outcome: 'ok', detail: null, fills: 2, ms: 1200, imageHash: 'h' + uniq(), ...over,
  })
  const read = (visionCallId: number, over: Partial<NewCaptureRead> = {}): NewCaptureRead => ({
    visionCallId, captureId: null, position: 0, side: 'buy', ticker: 'TQQQ', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03',
    orderType: null, orderPrice: null, orderPriceRead: false, orderedShares: null, orderTime: null,
    disposition: 'row', pendingStrategy: null, pendingId: null, correctionId: null, cites: null, setAsideUntil: null, ...over,
  })

  test('reads written without a transaction are one transaction of their own: a refused batch writes none', async () => {
    const callId = await repos.visionCallRepo.insert(call())
    const capId = uniq()
    const pid = uniq()
    const [id] = await repos.captureReadRepo.insertMany([read(callId, { captureId: capId })]) as [number]
    expect((await repos.captureReadRepo.listForCaptures([capId])).map((r) => r.id)).toEqual([id])
    const other = uniq()
    await expect(repos.captureReadRepo.insertMany([
      read(callId, { captureId: other, pendingStrategy: 'mr', pendingId: pid }), read(callId, { captureId: other, position: 1, pendingStrategy: 'mr', pendingId: pid }),
    ])).rejects.toThrow()
    expect(await repos.captureReadRepo.listForCaptures([other])).toEqual([])
  })

  test('a call, its reads and two decisions of one read round-trip; latestForReads returns the later', async () => {
    const callId = await repos.visionCallRepo.insert(call({ detail: 'timeout after 8s', outcome: 'timeout', fills: 0 }))
    const capId = uniq()
    const [r0, r1] = await db.transaction((tx) => repos.captureReadRepo.insertMany(tx, [
      read(callId, { captureId: capId, position: 0, fee: 7, orderType: 'LOC', orderPrice: 0n, orderPriceRead: true, orderedShares: 3, orderTime: '09:31:02', pendingStrategy: 'ib', pendingId: uniq() }),
      read(callId, { captureId: capId, position: 1, side: 'sell', filledOn: null, disposition: 'conflict', correctionId: 5, cites: { kind: 'fill', id: 9, day: '2026-11-02', shares: 3, price: 450_000n, orderPrice: null } }),
    ])) as [number, number]
    expect(r1).toBeGreaterThan(r0)

    const listed = await repos.captureReadRepo.listForCaptures([capId])
    expect(listed.map((r) => r.id)).toEqual([r0, r1])
    expect(listed[0]).toMatchObject({ visionCallId: callId, captureId: capId, position: 0, side: 'buy', ticker: 'TQQQ', shares: 3, price: 451_500n, fee: 7, filledOn: '2026-11-03', orderType: 'LOC', orderPrice: 0n, orderPriceRead: true, orderedShares: 3, orderTime: '09:31:02', disposition: 'row', sampleExpected: false, legacy: false })
    expect(typeof listed[0]!.price).toBe('bigint')
    expect(listed[1]).toMatchObject({ filledOn: null, orderPrice: null, orderPriceRead: false, disposition: 'conflict', correctionId: 5, cites: { kind: 'fill', id: 9, day: '2026-11-02', shares: 3, price: 450_000n, orderPrice: null } })

    const first = await db.transaction((tx) => repos.visionDecisionRepo.insert(tx, { readId: r0, captureId: capId, runId: 7, outcome: 'rejected', final: null, feeOverridden: false }))
    const second = await db.transaction((tx) => repos.visionDecisionRepo.insert(tx, {
      readId: r0, captureId: capId, runId: 7, outcome: 'confirmed', final: { side: 'buy', shares: 4, price: 452_000n, filledOn: '2026-11-03', fee: 9, orderPrice: 451_000n }, feeOverridden: true,
    }))
    expect(second).toBeGreaterThan(first)
    const latest = await repos.visionDecisionRepo.latestForReads([r0, r1])
    expect([...latest.keys()]).toEqual([r0])
    expect(latest.get(r0)).toMatchObject({ id: second, readId: r0, captureId: capId, runId: 7, outcome: 'confirmed', feeOverridden: true, final: { side: 'buy', shares: 4, price: 452_000n, filledOn: '2026-11-03', fee: 9, orderPrice: 451_000n } })
    expect(typeof latest.get(r0)!.decidedAt).toBe('string')
  })

  test('a rejected decision has no final values', async () => {
    const callId = await repos.visionCallRepo.insert(call())
    const [id] = await db.transaction((tx) => repos.captureReadRepo.insertMany(tx, [read(callId)])) as [number]
    await db.transaction((tx) => repos.visionDecisionRepo.insert(tx, { readId: id, captureId: null, runId: 7, outcome: 'rejected', final: null, feeOverridden: false }))
    expect((await repos.visionDecisionRepo.latestForReads([id])).get(id)).toMatchObject({ outcome: 'rejected', captureId: null, final: null })
  })

  test('a confirmed decision stored with no final fee reads back with a fee of 0 and one with no final values reads back as no final', async () => {
    const callId = await repos.visionCallRepo.insert(call())
    const [id] = await db.transaction((tx) => repos.captureReadRepo.insertMany(tx, [read(callId)])) as [number]
    await db.execute(sql`INSERT INTO vision_reviews (read_id, run_id, outcome, final_side, final_shares, final_price, final_filled_on, final_fee, fee_overridden) VALUES (${id}, 7, 'confirmed', 'buy', 3, 451500, '2026-11-03', NULL, 0)`)
    expect((await repos.visionDecisionRepo.latestForReads([id])).get(id)!.final).toEqual({ side: 'buy', shares: 3, price: 451_500n, filledOn: '2026-11-03', fee: 0, orderPrice: null })
    await db.execute(sql`INSERT INTO vision_reviews (read_id, run_id, outcome, fee_overridden) VALUES (${id}, 7, 'confirmed', 0)`)
    expect((await repos.visionDecisionRepo.latestForReads([id])).get(id)!.final).toBeNull()
  })

  test('forPending finds a read by (strategy, pending id) and the pair is unique', async () => {
    const callId = await repos.visionCallRepo.insert(call({ strategy: 'vr' }))
    const pid = uniq()
    const [id] = await db.transaction((tx) => repos.captureReadRepo.insertMany(tx, [read(callId, { pendingStrategy: 'vr', pendingId: pid })])) as [number]
    const found = await repos.captureReadRepo.forPending('vr', [pid, pid + 1])
    expect([...found.keys()]).toEqual([pid])
    expect(found.get(pid)!.id).toBe(id)
    expect((await repos.captureReadRepo.forPending('mr', [pid])).size).toBe(0)
    await expect(db.transaction((tx) => repos.captureReadRepo.insertMany(tx, [read(callId, { pendingStrategy: 'vr', pendingId: pid })]))).rejects.toThrow()
    // The same id of another strategy is another pair; reads with no waiting row never collide.
    await db.transaction((tx) => repos.captureReadRepo.insertMany(tx, [read(callId, { pendingStrategy: 'ib', pendingId: pid }), read(callId), read(callId)]))
  })

  test('update patches the links and the sample flag of a read', async () => {
    const callId = await repos.visionCallRepo.insert(call({ strategy: 'vr' }))
    const capId = uniq()
    const [id] = await db.transaction((tx) => repos.captureReadRepo.insertMany(tx, [read(callId, { captureId: capId, disposition: 'set-aside', setAsideUntil: '2026-11-20' })])) as [number]
    const pid = uniq()
    await db.transaction((tx) => repos.captureReadRepo.update(tx, id, { disposition: 'row', pendingStrategy: 'vr', pendingId: pid, sampleExpected: true }))
    const [after] = await repos.captureReadRepo.listForCaptures([capId])
    expect(after).toMatchObject({ disposition: 'row', pendingStrategy: 'vr', pendingId: pid, sampleExpected: true, setAsideUntil: '2026-11-20' })
  })

  test('listSetAside lists a run\'s set-aside reads until their day passes, and only the newest call\'s reads of a capture', async () => {
    const runId = 880_000 + uniq() % 100_000
    const capture = async (hash: string) => {
      const [res] = await db.execute(sql`INSERT INTO captures (run_id, image_hash, status) VALUES (${runId}, ${hash}, 'parsed')`) as unknown as [{ insertId: number }]
      return res.insertId
    }
    const capA = await capture('a' + uniq())
    const capB = await capture('b' + uniq())
    const old = await repos.visionCallRepo.insert(call({ strategy: 'vr', runId }))
    const newer = await repos.visionCallRepo.insert(call({ strategy: 'vr', runId }))
    const [stale, fresh, expired, other] = await db.transaction((tx) => repos.captureReadRepo.insertMany(tx, [
      read(old, { captureId: capA, disposition: 'set-aside', setAsideUntil: '2026-12-31' }),
      read(newer, { captureId: capA, disposition: 'set-aside', setAsideUntil: '2026-12-31' }),
      read(newer, { captureId: capB, disposition: 'set-aside', setAsideUntil: '2026-12-01' }),
      read(newer, { captureId: capB, position: 1, disposition: 'row' }),
    ])) as [number, number, number, number]
    expect((await repos.captureReadRepo.listSetAside(runId, '2026-12-01')).map((r) => r.id)).toEqual([fresh, expired])
    expect((await repos.captureReadRepo.listSetAside(runId, '2026-12-02')).map((r) => r.id)).toEqual([fresh])
    expect(await repos.captureReadRepo.listSetAside(runId + 1, '2026-12-01')).toEqual([])
    expect([stale, other].length).toBe(2)
  })
})
