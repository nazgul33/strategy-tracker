import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { sql } from 'drizzle-orm'
import { decide, decideReject, writeOne } from './ib-review-fixture'
import { freezeDecision } from '../src/domain/vision-records'
import type { NewCaptureRead, PendingStrategy } from '../src/domain/vision-records-types'
import { NO_RECORD } from './decision-fakes'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

// sweepOrphans deletes globally, so this suite runs on its own scratch database
// (like scripts/e2e.ts) and never touches the tables other suites share in st_test.
describeIf('vision janitor (db): the one image rule over every image, records never deleted', () => {
  const SCRATCH = `st_janitor_${Date.now().toString(36)}_${process.pid.toString(36)}`
  let repos: ReturnType<typeof getRepos>
  let parent: Awaited<ReturnType<typeof getDb>> | undefined
  let scratch: Awaited<ReturnType<typeof getDb>> | undefined
  let created = false

  beforeAll(async () => {
    if (!/^st_janitor_[a-z0-9]+_[a-z0-9]+$/.test(SCRATCH)) throw new Error(`unexpected scratch db name '${SCRATCH}'`)
    const url = new URL(process.env.TEST_DATABASE_URL!)
    parent = await getDb(url.toString())
    await parent.$client.query(`CREATE DATABASE \`${SCRATCH}\``)
    created = true
    url.pathname = `/${SCRATCH}`
    scratch = await getDb(url.toString())
    await applyMigrations(scratch)
    repos = getRepos(scratch)
  })

  afterAll(async () => {
    try {
      if (created) await parent!.$client.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``)
    } finally {
      await scratch?.$client.end()
      await parent?.$client.end()
    }
  })

  async function newCapture(): Promise<{ runId: number; captureId: number }> {
    const stamp = Date.now() + '-' + Math.random().toString(36).slice(2)
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'J' + stamp.slice(-8), name: 'janitor-' + stamp, poolCents: 1000, costPpm: 10 })
    const ins = await repos.captureRepo.insert({ runId, chatId: 'c', imageHash: 'h' + stamp, status: 'parsed' })
    return { runId, captureId: ins.id! }
  }
  const TODAY = '2026-12-13'
  const image = (captureId: number) => repos.captureImageRepo.insertIgnore({ captureId, mime: 'image/png', bytes: Buffer.from('png'), byteLen: 3 })
  const pending = (runId: number, captureId: number, status: 'pending' | 'confirmed' | 'rejected') =>
    repos.pendingRepo.insert({ runId, captureId, bucketIdx: null, side: 'buy', ticker: 'JJ', shares: 1, price: 100n, fee: null, filledOn: '2026-02-10', status })

  /** A call of the strategy, one read of the capture (set-aside until `until` when given) and, when `decided`, a decision on it. */
  async function seedRead(captureId: number, runId: number, strategy: PendingStrategy, opts: { until?: string; decided?: boolean; callId?: number } = {}) {
    const visionCallId = opts.callId ?? await repos.visionCallRepo.insert({ source: 'telegram', purpose: 'read', strategy, runId, model: 'm', promptVersion: 'abcdef012345', outcome: 'ok', detail: null, fills: 1, ms: 5, imageHash: 'h' + captureId + '-' + Math.random().toString(36).slice(2) })
    const read: NewCaptureRead = {
      visionCallId, captureId, position: 0, side: 'buy', ticker: 'JJ', shares: 5, price: 1234567n, fee: null, filledOn: '2026-02-10', orderType: null, orderPrice: null, orderPriceRead: false,
      orderedShares: null, orderTime: null, disposition: opts.until === undefined ? 'row' : 'set-aside', pendingStrategy: null, pendingId: null, correctionId: null, cites: null, setAsideUntil: opts.until ?? null,
    }
    const [readId] = await repos.captureReadRepo.insertMany([read]) as [number]
    if (opts.decided) await scratch!.transaction((tx) => freezeDecision(tx, { readId, captureId, runId, outcome: 'rejected', final: null, feeOverridden: false }, false))
    return { readId, visionCallId }
  }
  const records = async (captureId: number) => {
    const reads = await repos.captureReadRepo.listForCaptures([captureId])
    const decisions = await repos.visionDecisionRepo.latestForReads(reads.map((r) => r.id))
    return { reads: reads.length, decisions: decisions.size }
  }

  test('sweepOrphans deletes an unkept image with no live pending row, and keeps its calls, reads and decisions', async () => {
    const { runId, captureId } = await newCapture()
    await image(captureId)
    await pending(runId, captureId, 'confirmed')
    await seedRead(captureId, runId, 'mr', { decided: true })
    const swept: number[] = await repos.captureImageRepo.sweepOrphans(TODAY)
    expect(swept).toContain(captureId)
    expect(await repos.captureImageRepo.getBytes(captureId)).toBeNull()
    expect(await records(captureId)).toEqual({ reads: 1, decisions: 1 })
  })

  test('sweepOrphans keeps an unkept image while a pending row is live', async () => {
    const { runId, captureId } = await newCapture()
    await image(captureId)
    await pending(runId, captureId, 'pending')
    const swept: number[] = await repos.captureImageRepo.sweepOrphans(TODAY)
    expect(swept).not.toContain(captureId)
    expect(await repos.captureImageRepo.getBytes(captureId)).not.toBeNull()
  })

  test('sweepOrphans keeps a kept image with no live pending row, and its records', async () => {
    const { runId, captureId } = await newCapture()
    await image(captureId)
    await repos.captureImageRepo.setKeep(captureId)
    await pending(runId, captureId, 'confirmed')
    await seedRead(captureId, runId, 'mr', { decided: true })
    const swept: number[] = await repos.captureImageRepo.sweepOrphans(TODAY)
    expect(swept).not.toContain(captureId)
    expect(await repos.captureImageRepo.getBytes(captureId)).not.toBeNull()
    expect(await records(captureId)).toEqual({ reads: 1, decisions: 1 })
  })

  test('sweepOrphans keeps a capture marked as a test sample', async () => {
    const { captureId } = await newCapture()
    await image(captureId)
    await scratch!.execute(sql`UPDATE captures SET sample_marked_at = now() WHERE id = ${captureId}`)
    expect(await repos.captureImageRepo.isSample(captureId)).toBe(true)
    const swept: number[] = await repos.captureImageRepo.sweepOrphans(TODAY)
    expect(swept).not.toContain(captureId)
    expect(await repos.captureImageRepo.getBytes(captureId)).not.toBeNull()
  })

  test('sweepOrphans keeps an image while a set-aside read of it is listed and deletes it once its day has passed', async () => {
    const listed = await newCapture()
    const passed = await newCapture()
    for (const c of [listed, passed]) await image(c.captureId)
    await seedRead(listed.captureId, listed.runId, 'vr', { until: TODAY })
    await seedRead(passed.captureId, passed.runId, 'vr', { until: '2026-12-12' })
    expect(await repos.captureReadRepo.hasListedSetAside(listed.captureId, TODAY)).toBe(true)
    expect(await repos.captureReadRepo.hasListedSetAside(passed.captureId, TODAY)).toBe(false)
    const swept: number[] = await repos.captureImageRepo.sweepOrphans(TODAY)
    expect(swept).not.toContain(listed.captureId)
    expect(swept).toContain(passed.captureId)
    expect(await records(passed.captureId)).toEqual({ reads: 1, decisions: 0 })
  })

  test('only the newest call\'s set-aside reads keep an image: a capture read again whose newest call set nothing aside is swept', async () => {
    const { runId, captureId } = await newCapture()
    await image(captureId)
    await seedRead(captureId, runId, 'vr', { until: TODAY })
    await seedRead(captureId, runId, 'vr')
    expect(await repos.captureReadRepo.hasListedSetAside(captureId, TODAY)).toBe(false)
    const swept: number[] = await repos.captureImageRepo.sweepOrphans(TODAY)
    expect(swept).toContain(captureId)
  })

  test('sweepOrphans never deletes a record: reads and decisions of swept and orphaned captures stay, ids ascend and are unique', async () => {
    const a = await newCapture()
    const b = await newCapture()
    await image(a.captureId)
    await image(b.captureId)
    await seedRead(a.captureId, a.runId, 'mr', { decided: true })
    await seedRead(b.captureId, b.runId, 'ib', { decided: true })
    const swept: number[] = await repos.captureImageRepo.sweepOrphans(TODAY)
    expect(swept).toEqual(expect.arrayContaining([a.captureId, b.captureId]))
    expect([...swept].sort((x, y) => x - y)).toEqual(swept)
    expect(new Set(swept).size).toBe(swept.length)
    expect(await records(a.captureId)).toEqual({ reads: 1, decisions: 1 })
    expect(await records(b.captureId)).toEqual({ reads: 1, decisions: 1 })
    expect(await repos.captureImageRepo.sweepOrphans(TODAY)).not.toContain(a.captureId)
  })

  test('sweepOrphans leaves a half-decided capture alone', async () => {
    const { runId, captureId } = await newCapture()
    await image(captureId)
    await pending(runId, captureId, 'pending')
    await pending(runId, captureId, 'confirmed')
    await seedRead(captureId, runId, 'mr', { decided: true })
    const swept: number[] = await repos.captureImageRepo.sweepOrphans(TODAY)
    expect(swept).not.toContain(captureId)
    expect(await repos.captureImageRepo.getBytes(captureId)).not.toBeNull()
  })

  test('discard deletes the image of a kept capture only: reads and decisions stay, another capture is left alone', async () => {
    const a = await newCapture()
    const b = await newCapture()
    for (const c of [a, b]) {
      await image(c.captureId)
      await repos.captureImageRepo.setKeep(c.captureId)
      await seedRead(c.captureId, c.runId, 'mr', { decided: true })
    }
    expect(await repos.captureImageRepo.discard(a.captureId)).toBe('deleted')
    expect(await repos.captureImageRepo.getBytes(a.captureId)).toBeNull()
    expect(await records(a.captureId)).toEqual({ reads: 1, decisions: 1 })
    expect(await repos.captureImageRepo.getBytes(b.captureId)).not.toBeNull()
  })

  test('discard answers not-found for an unkept or missing image and sample-marked for a marked sample, deleting nothing', async () => {
    const unkept = await newCapture()
    await image(unkept.captureId)
    expect(await repos.captureImageRepo.discard(unkept.captureId)).toBe('not-found')
    expect(await repos.captureImageRepo.discard(999_999_999)).toBe('not-found')
    const marked = await newCapture()
    await image(marked.captureId)
    await repos.captureImageRepo.setKeep(marked.captureId)
    await scratch!.execute(sql`UPDATE captures SET sample_marked_at = now() WHERE id = ${marked.captureId}`)
    expect(await repos.captureImageRepo.discard(marked.captureId)).toBe('sample-marked')
    expect(await repos.captureImageRepo.getBytes(marked.captureId)).not.toBeNull()
    expect(await repos.captureImageRepo.getBytes(unkept.captureId)).not.toBeNull()
  })

  test('listKept lists the kept captures of one strategy that have a decision, newest first', async () => {
    const mr = await newCapture()
    const ib = await newCapture()
    const undecided = await newCapture()
    for (const c of [mr, ib, undecided]) { await image(c.captureId); await repos.captureImageRepo.setKeep(c.captureId) }
    // listKept goes by the call that read the capture
    for (const [c, strategy, decided] of [[mr, 'mr', true], [ib, 'ib', true], [undecided, 'mr', false]] as const) {
      const { visionCallId } = await seedRead(c.captureId, c.runId, strategy, { decided })
      await scratch!.execute(sql`UPDATE captures SET vision_call_id = ${visionCallId} WHERE id = ${c.captureId}`)
    }
    const mine = [mr.captureId, ib.captureId, undecided.captureId]
    expect((await repos.captureImageRepo.listKept('mr', 1000)).map((k) => k.captureId).filter((id) => mine.includes(id))).toEqual([mr.captureId])
    expect((await repos.captureImageRepo.listKept('ib', 1000)).map((k) => k.captureId).filter((id) => mine.includes(id))).toEqual([ib.captureId])
    expect((await repos.captureImageRepo.listKept('vr', 1000)).map((k) => k.captureId).filter((id) => mine.includes(id))).toEqual([])
  })

  async function newVrCapture(): Promise<{ runId: number; captureId: number }> {
    const stamp = Date.now() + '-' + Math.random().toString(36).slice(2)
    const runId = await repos.vrRunRepo.create({ ticker: 'V' + stamp.slice(-8), name: 'janitor-vr-' + stamp, costPpm: 10, g: 10, formula: 'basic',
      bandPpm: 150_000, spendLimitPpm: 500_000, cycleDepositCents: 0, initialVCents: 100_000, openingCashCents: 100_000, openedOn: '2026-02-10' })
    const ins = await repos.captureRepo.insert({ runId, chatId: 'c', imageHash: 'h' + stamp, status: 'parsed' })
    return { runId, captureId: ins.id! }
  }
  const vrPending = async (runId: number, captureId: number) => (await repos.vrPendingRepo.insertMany([
    { runId, captureId, side: 'buy', shares: 1, price: 100n, fee: null, filledOn: '2026-02-10', dateRead: true, dupPrice: null, orderPrice: null },
  ]))[0]!

  test('sweepOrphans keeps an unkept image while a VR pending row is waiting', async () => {
    const { runId, captureId } = await newVrCapture()
    await image(captureId)
    await vrPending(runId, captureId)
    const swept: number[] = await repos.captureImageRepo.sweepOrphans(TODAY)
    expect(swept).not.toContain(captureId)
    expect(await repos.captureImageRepo.getBytes(captureId)).not.toBeNull()
  })

  test('sweepOrphans deletes it once that row is confirmed or rejected', async () => {
    const a = await newVrCapture()
    await image(a.captureId)
    const pid = await vrPending(a.runId, a.captureId)
    await repos.vrPendingRepo.writeDay({
      runId: a.runId, confirm: [{ rowId: pid, fill: { runId: a.runId, side: 'buy', shares: 1, price: 100n, fee: 0, filledOn: '2026-02-10', source: 'capture' }, record: NO_RECORD }], deleteFillIds: [], clear: [], stamp: [],
    })
    const b = await newVrCapture()
    await image(b.captureId)
    await repos.vrPendingRepo.reject(b.runId, await vrPending(b.runId, b.captureId), NO_RECORD)
    const swept: number[] = await repos.captureImageRepo.sweepOrphans(TODAY)
    expect(swept).toContain(a.captureId)
    expect(swept).toContain(b.captureId)
    expect(await repos.captureImageRepo.getBytes(a.captureId)).toBeNull()
    expect(await repos.captureImageRepo.getBytes(b.captureId)).toBeNull()
  })

  async function newIbCapture(): Promise<{ runId: number; captureId: number }> {
    const stamp = Date.now() + '-' + Math.random().toString(36).slice(2)
    const runId = await repos.ibRunRepo.create({ ticker: 'I' + stamp.slice(-8), name: 'janitor-ib-' + stamp, costPpm: 10, startDate: '2026-02-09',
      splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30 })
    const ins = await repos.captureRepo.insert({ runId, chatId: 'c', imageHash: 'h' + stamp, status: 'parsed' })
    return { runId, captureId: ins.id! }
  }
  const ibPending = async (runId: number, captureId: number) => (await repos.ibPendingRepo.insertMany([
    { runId, captureId, side: 'buy', shares: 1, price: 100n, fee: null, filledOn: '2026-02-10', dateRead: true, dupPrice: null, orderPrice: null },
  ]))[0]!

  test('sweepOrphans keeps an unkept image while an IB pending row is waiting', async () => {
    const { runId, captureId } = await newIbCapture()
    await image(captureId)
    const decided = await ibPending(runId, captureId)
    await repos.ibPendingRepo.reject(runId, decided, decideReject(runId, decided, captureId))
    await ibPending(runId, captureId)
    const swept: number[] = await repos.captureImageRepo.sweepOrphans(TODAY)
    expect(swept).not.toContain(captureId)
    expect(await repos.captureImageRepo.getBytes(captureId)).not.toBeNull()
  })

  test('sweepOrphans deletes an image whose IB rows are only confirmed or rejected', async () => {
    const a = await newIbCapture()
    await image(a.captureId)
    const pid = await ibPending(a.runId, a.captureId)
    await writeOne(repos.ibPendingRepo, a.runId, pid, { runId: a.runId, side: 'buy', shares: 1, price: 100n, fee: 0, filledOn: '2026-02-10', source: 'capture', orderKind: null, orderPrice: null }, decide(a.runId, pid, a.captureId))
    const b = await newIbCapture()
    await image(b.captureId)
    const rejectedId = await ibPending(b.runId, b.captureId)
    await repos.ibPendingRepo.reject(b.runId, rejectedId, decideReject(b.runId, rejectedId, b.captureId))
    const swept: number[] = await repos.captureImageRepo.sweepOrphans(TODAY)
    expect(swept).toContain(a.captureId)
    expect(swept).toContain(b.captureId)
    expect(await repos.captureImageRepo.getBytes(a.captureId)).toBeNull()
    expect(await repos.captureImageRepo.getBytes(b.captureId)).toBeNull()
  })

  const ibFill = (runId: number) => ({ runId, side: 'buy' as const, shares: 1, price: 100n, fee: 0, filledOn: '2026-02-10', source: 'capture' as const, orderKind: null, orderPrice: null })

  test('sweepOrphans leaves a kept IB screenshot decided over time (a one-row writeDay with keep, a later reject, one that keeps nothing), and every decision stays', async () => {
    const { runId, captureId } = await newIbCapture()
    await image(captureId)
    const [a, b, c] = [await ibPending(runId, captureId), await ibPending(runId, captureId), await ibPending(runId, captureId)] as [number, number, number]
    const reads = await repos.captureReadRepo.insertMany([a, b, c].map((id, position) => ({
      visionCallId: 1, captureId, position, side: 'buy' as const, ticker: 'JJ', shares: 1, price: 100n, fee: null, filledOn: '2026-02-10', orderType: null, orderPrice: null, orderPriceRead: false,
      orderedShares: null, orderTime: null, disposition: 'row' as const, pendingStrategy: 'ib' as const, pendingId: id, correctionId: null, cites: null, setAsideUntil: null,
    })))
    // the decisions cite the rows' own reads
    const on = <T extends { record: { decision: { readId: number } | null } }>(d: T, n: number): T => ({ ...d, record: { ...d.record, decision: { ...d.record.decision!, readId: reads[n]! } } })
    await writeOne(repos.ibPendingRepo, runId, a, ibFill(runId), on(decide(runId, a, captureId, true), 0))
    await repos.ibPendingRepo.reject(runId, b, on(decideReject(runId, b, captureId), 1))
    await repos.ibPendingRepo.writeDay(runId, { deleteIds: [], confirm: [{ id: c, fill: ibFill(runId), record: on(decide(runId, c, captureId), 2).record }], clear: [] })
    const swept: number[] = await repos.captureImageRepo.sweepOrphans(TODAY)
    expect(swept).not.toContain(captureId)
    expect(await repos.captureImageRepo.isKept(captureId)).toBe(true)
    expect(await repos.captureImageRepo.getBytes(captureId)).not.toBeNull()
    const latest = await repos.visionDecisionRepo.latestForReads(reads)
    expect([...latest.values()].map((d) => d.outcome)).toEqual(['confirmed', 'rejected', 'confirmed'])
  })
})
