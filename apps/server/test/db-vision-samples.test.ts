import { describe, test, expect, beforeAll, afterEach } from 'bun:test'
import { sql } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import type { Db } from '../src/db/db-type'
import { getRepos } from '../src/db/repos'
import type { NewCaptureRead } from '../src/domain/vision-records-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

// The test-sample repository over a real MariaDB: marking, unmarking, the list, the replaced image and the reads of one call.
describeIf('db integration: test samples', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  const made: number[] = []
  afterEach(async () => {
    for (const captureId of made.splice(0)) await repos.captureImageRepo.deleteFor(captureId)
  })

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`

  /** Two captures cut from one screenshot (one call), the first with three reads, one of them taken by no capture. */
  async function twoCaptures() {
    const u = uniq()
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'S' + u.slice(-10), name: 'sample-' + u, poolCents: 1000, costPpm: 10 })
    const visionCallId = await repos.visionCallRepo.insert({ source: 'web', purpose: 'read', strategy: 'mr', runId, model: 'm', promptVersion: 'abcdef012345', outcome: 'ok', detail: null, fills: 3, ms: 5, imageHash: 'h' + u })
    const captureIds: number[] = []
    for (const k of ['a', 'b']) {
      const id = (await repos.captureRepo.insert({ runId, chatId: 'c', imageHash: `h${u}${k}`, status: 'parsed' })).id!
      made.push(id)
      captureIds.push(id)
      await repos.captureImageRepo.insertIgnore({ captureId: id, mime: 'image/png', bytes: Buffer.from('png-' + k), byteLen: 5 })
      await db.execute(sql`UPDATE captures SET vision_call_id = ${visionCallId} WHERE id = ${id}`)
    }
    const read = (position: number, captureId: number | null): NewCaptureRead => ({
      visionCallId, captureId, position, side: 'buy', ticker: 'SS', shares: 5 + position, price: 1234567n, fee: null, filledOn: '2026-02-10', orderType: null, orderPrice: null, orderPriceRead: false,
      orderedShares: null, orderTime: null, disposition: captureId === null ? 'other-ticker' : 'row', pendingStrategy: null, pendingId: null, correctionId: null, cites: null, setAsideUntil: null,
    })
    const readIds = await repos.captureReadRepo.insertMany([read(0, captureIds[0]!), read(1, captureIds[1]!), read(2, null)])
    return { runId, visionCallId, captureIds: captureIds as [number, number], readIds: readIds as [number, number, number] }
  }
  const expectedOf = async (callId: number) => (await repos.captureReadRepo.listForCall(callId)).map((r) => r.sampleExpected)

  test('listForCall returns every read of the call, the capture-less one too, by id', async () => {
    const { visionCallId, readIds } = await twoCaptures()
    expect((await repos.captureReadRepo.listForCall(visionCallId)).map((r) => r.id)).toEqual(readIds)
    expect(await repos.captureReadRepo.listForCall(2_000_000_000)).toEqual([])
  })

  test('marking stamps the capture, keeps the image and sets the chosen reads only; marking again replaces them', async () => {
    const { visionCallId, captureIds, readIds } = await twoCaptures()
    const [first] = captureIds
    expect(await repos.visionSampleRepo.imageOf(first)).toEqual({ visionCallId, marked: false })
    expect(await repos.captureImageRepo.isKept(first)).toBe(false)
    await repos.visionSampleRepo.mark(first, readIds, [readIds[0], readIds[2]])
    expect(await repos.visionSampleRepo.imageOf(first)).toEqual({ visionCallId, marked: true })
    expect(await repos.captureImageRepo.isKept(first)).toBe(true)
    expect(await repos.captureImageRepo.isSample(first)).toBe(true)
    expect(await expectedOf(visionCallId)).toEqual([true, false, true])
    await repos.visionSampleRepo.mark(first, readIds, [readIds[1]])
    expect(await expectedOf(visionCallId)).toEqual([false, true, false])
    expect(await repos.visionSampleRepo.imageOf(2_000_000_000)).toBeNull()
  })

  test('a marked capture is listed with its image type and its call; the page cannot delete it (sample-marked) until it is unmarked', async () => {
    const { visionCallId, captureIds, readIds } = await twoCaptures()
    const [first, second] = captureIds
    await repos.visionSampleRepo.mark(first, readIds, [readIds[0]])
    const listed = (await repos.visionSampleRepo.listMarked()).filter((m) => captureIds.includes(m.captureId))
    expect(listed).toEqual([{ captureId: first, mime: 'image/png', byteLen: 5, masked: false, markedAt: expect.stringMatching(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/), visionCallId, calledAt: expect.stringMatching(/^\d{4}-\d\d-\d\d /) }])
    expect(await repos.captureImageRepo.discard(first)).toBe('sample-marked')
    expect(await repos.captureImageRepo.sweepOrphans('2026-12-13')).not.toContain(first)
    expect(await repos.visionSampleRepo.unmark(second)).toBe(false)
    expect(await repos.visionSampleRepo.unmark(first)).toBe(true)
    expect(await repos.visionSampleRepo.unmark(first)).toBe(false)
    expect(await repos.captureImageRepo.discard(first)).toBe('deleted')
  })

  test('captures of one call share the chosen reads: unmarking one keeps them while the other is marked', async () => {
    const { visionCallId, captureIds, readIds } = await twoCaptures()
    const [first, second] = captureIds
    await repos.visionSampleRepo.mark(first, readIds, [readIds[0]])
    await repos.visionSampleRepo.mark(second, readIds, [readIds[0]])
    await repos.visionSampleRepo.unmark(first)
    expect(await expectedOf(visionCallId)).toEqual([true, false, false])
    await repos.visionSampleRepo.unmark(second)
    expect(await expectedOf(visionCallId)).toEqual([false, false, false])
  })

  const imageRow = async (captureId: number) => {
    const [row] = (await db.execute(sql`SELECT ci.byte_len AS len, c.masked AS masked FROM capture_images ci JOIN captures c ON c.id = ci.capture_id WHERE ci.capture_id = ${captureId}`))[0] as unknown as { len: number; masked: number }[]
    return { len: Number(row!.len), masked: Number(row!.masked) }
  }

  test('maskImage replaces the stored bytes and the length, sets masked, and answers not-found without an image', async () => {
    const { captureIds } = await twoCaptures()
    const [first] = captureIds
    let seen: Buffer | null = null
    expect(await repos.visionSampleRepo.maskImage(first, async (image) => { seen = image.bytes; return { bytes: new Uint8Array([9, 9, 9]) } })).toEqual({ ok: true })
    expect(seen!.toString()).toBe('png-a')
    expect(Array.from((await repos.captureImageRepo.getBytes(first))!.bytes)).toEqual([9, 9, 9])
    expect(await imageRow(first)).toEqual({ len: 3, masked: 1 })
    expect(await repos.visionSampleRepo.maskImage(2_000_000_000, async () => ({ bytes: new Uint8Array([1]) }))).toEqual({ error: 'not-found' })
  })

  test('a refused mask changes nothing; the copies of the same call with the same bytes are replaced with it, others are not', async () => {
    const { captureIds, runId, visionCallId } = await twoCaptures()
    const [first, second] = captureIds
    // The second is a copy of the first picture; a third capture of the call differs; a fourth, of another call, has the same bytes.
    await db.execute(sql`UPDATE capture_images SET bytes = ${Buffer.from('png-a')} WHERE capture_id = ${second}`)
    const mk = async (call: number | null, bytes: string) => {
      const id = (await repos.captureRepo.insert({ runId, chatId: 'c', imageHash: 'h' + uniq(), status: 'parsed' })).id!
      made.push(id)
      await repos.captureImageRepo.insertIgnore({ captureId: id, mime: 'image/png', bytes: Buffer.from(bytes), byteLen: bytes.length })
      if (call !== null) await db.execute(sql`UPDATE captures SET vision_call_id = ${call} WHERE id = ${id}`)
      return id
    }
    const odd = await mk(visionCallId, 'png-z')
    const otherCall = await repos.visionCallRepo.insert({ source: 'web', purpose: 'read', strategy: 'mr', runId, model: 'm', promptVersion: 'abcdef012345', outcome: 'ok', detail: null, fills: 1, ms: 5, imageHash: 'h' + uniq() })
    const foreign = await mk(otherCall, 'png-a')
    const refused = await repos.visionSampleRepo.maskImage(first, async () => ({ error: 'no-area' }))
    expect(refused).toEqual({ error: 'no-area' })
    expect((await repos.captureImageRepo.getBytes(second))!.bytes.toString()).toBe('png-a')
    expect(await repos.visionSampleRepo.maskImage(first, async () => ({ bytes: new Uint8Array([7, 7]) }))).toEqual({ ok: true })
    for (const id of [first, second]) expect([id, Array.from((await repos.captureImageRepo.getBytes(id))!.bytes), (await imageRow(id)).masked]).toEqual([id, [7, 7], 1])
    expect((await repos.captureImageRepo.getBytes(odd))!.bytes.toString()).toBe('png-z')
    expect((await repos.captureImageRepo.getBytes(foreign))!.bytes.toString()).toBe('png-a')
    expect([(await imageRow(odd)).masked, (await imageRow(foreign)).masked]).toEqual([0, 0])
  })

  test('listMarked tells whether the stored picture was masked', async () => {
    const { captureIds, readIds } = await twoCaptures()
    const [first, second] = captureIds
    await repos.visionSampleRepo.mark(first, readIds, [readIds[0]])
    await repos.visionSampleRepo.mark(second, readIds, [readIds[0]])
    await repos.visionSampleRepo.maskImage(second, async () => ({ bytes: new Uint8Array([5]) }))
    const listed = (await repos.visionSampleRepo.listMarked()).filter((m) => captureIds.includes(m.captureId))
    expect(listed.map((m) => [m.captureId, m.masked])).toEqual([[first, false], [second, true]])
  })
})
