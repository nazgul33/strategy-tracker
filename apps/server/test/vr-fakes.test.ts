import { describe, test, expect } from 'bun:test'
import type { NewVrFill, NewVrPending } from '../src/domain/vr/repo-types'
import { makeChoiceFakes } from './capture-choice-fakes'
import { makeVrFakes } from './vr-fakes'
import { NO_RECORD, noRecords } from './decision-fakes'

const pendingRow = (runId: number, over: Partial<NewVrPending> = {}): NewVrPending =>
  ({ runId, captureId: 1, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null, ...over })
const fillFor = (runId: number, over: Partial<NewVrFill> = {}): NewVrFill =>
  ({ runId, side: 'buy', shares: 3, price: 451_500n, fee: 3, filledOn: '2026-11-03', source: 'capture', ...over })

describe('fake vrPendingRepo.confirm behaves like the real one', () => {
  test('two confirms started together on one pending row give one fill id and one null', async () => {
    const f = makeVrFakes()
    const [id] = await f.repos.vrPendingRepo.insertMany([pendingRow(7)])
    const results = await Promise.all([
      f.repos.vrPendingRepo.confirm(7, id!, fillFor(7), NO_RECORD),
      f.repos.vrPendingRepo.confirm(7, id!, fillFor(7), NO_RECORD),
    ])
    expect(results.filter((r) => r === null)).toHaveLength(1)
    expect(results.filter((r) => typeof r === 'number')).toHaveLength(1)
    expect(f.fills).toHaveLength(1)
    expect((await f.repos.vrPendingRepo.get(7, id!))!.status).toBe('confirmed')
  })

  test('a confirm whose fill insert throws leaves the row pending and adds no fill', async () => {
    const f = makeVrFakes()
    const [id] = await f.repos.vrPendingRepo.insertMany([pendingRow(7)])
    f.repos.vrFillRepo.insert = async () => { throw new Error('insert failed') }
    await expect(f.repos.vrPendingRepo.confirm(7, id!, fillFor(7), NO_RECORD)).rejects.toThrow('insert failed')
    expect((await f.repos.vrPendingRepo.get(7, id!))!.status).toBe('pending')
    expect(f.fills).toHaveLength(0)
  })

  test('get() reads pending while the confirm\'s insert is held open', async () => {
    const f = makeVrFakes()
    const [id] = await f.repos.vrPendingRepo.insertMany([pendingRow(7)])
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    const realInsert = f.repos.vrFillRepo.insert
    f.repos.vrFillRepo.insert = async (fill) => { await held; return realInsert(fill) }
    const confirming = f.repos.vrPendingRepo.confirm(7, id!, fillFor(7), NO_RECORD)
    expect((await f.repos.vrPendingRepo.get(7, id!))!.status).toBe('pending')
    expect(await f.repos.vrPendingRepo.listForRun(7, 'pending')).toHaveLength(1)
    expect(await f.repos.vrPendingRepo.confirm(7, id!, fillFor(7), NO_RECORD)).toBeNull()
    release()
    expect(typeof (await confirming)).toBe('number')
    expect((await f.repos.vrPendingRepo.get(7, id!))!.status).toBe('confirmed')
    expect(f.fills).toHaveLength(1)
  })

  test('a fill for another run throws before anything is written', async () => {
    const f = makeVrFakes()
    const [id] = await f.repos.vrPendingRepo.insertMany([pendingRow(7)])
    await expect(f.repos.vrPendingRepo.confirm(7, id!, fillFor(8), NO_RECORD)).rejects.toThrow('fill.runId')
    expect((await f.repos.vrPendingRepo.get(7, id!))!.status).toBe('pending')
    expect(f.fills).toHaveLength(0)
  })
})

describe('fake hasAnyForCapture', () => {
  test('true for a row in any status, false for a capture without one', async () => {
    const f = makeVrFakes()
    const [, b, c] = await f.repos.vrPendingRepo.insertMany([pendingRow(7, { captureId: 1 }), pendingRow(7, { captureId: 2 }), pendingRow(7, { captureId: 3 })])
    await f.repos.vrPendingRepo.reject(7, b!, NO_RECORD)
    await f.repos.vrPendingRepo.confirm(7, c!, fillFor(7), NO_RECORD)
    expect(await Promise.all([1, 2, 3, 4].map((id) => f.repos.vrPendingRepo.hasAnyForCapture(id)))).toEqual([true, true, true, false])
  })
})

describe('fake ids are never handed out again, as the database\'s auto-increment', () => {
  test('a deleted fill\'s or cash movement\'s id, and the last fill id after Confirm all deletes it, are not reused', async () => {
    const f = makeVrFakes()
    const first = await f.repos.vrFillRepo.insert(fillFor(7))
    await f.repos.vrFillRepo.deleteById(7, first)
    expect(await f.repos.vrFillRepo.insert(fillFor(7))).toBe(first + 1)
    const move = await f.repos.vrCashRepo.insert({ runId: 7, kind: 'deposit', amountCents: 100, movedOn: '2026-11-03', note: null, cycleId: null })
    await f.repos.vrCashRepo.deleteById(7, move)
    expect(await f.repos.vrCashRepo.insert({ runId: 7, kind: 'deposit', amountCents: 100, movedOn: '2026-11-03', note: null, cycleId: null })).toBe(move + 1)
    const [row] = await f.repos.vrPendingRepo.insertMany([pendingRow(7)])
    const last = Math.max(...f.fills.map((x) => x.id))
    await f.repos.vrPendingRepo.confirmReplacing({ runId: 7, rowIds: [row!], deleteFillIds: [last], fills: [fillFor(7)], records: noRecords([row!]) })
    expect(f.fills.map((x) => x.id)).toEqual([last + 1])
  })
})

describe('fake identity columns and shown records', () => {
  const identity = { orderType: '매수', orderedShares: 12, orderTime: '09:31:05' }

  test('rows and fills keep the identity, null when absent; confirm copies what the fill carries', async () => {
    const f = makeVrFakes()
    const [a, b] = await f.repos.vrPendingRepo.insertMany([pendingRow(7, identity), pendingRow(7)])
    expect(await f.repos.vrPendingRepo.get(7, a!)).toMatchObject(identity)
    expect(await f.repos.vrPendingRepo.get(7, b!)).toMatchObject({ orderType: null, orderedShares: null, orderTime: null })
    const booked = (await f.repos.vrPendingRepo.confirm(7, a!, fillFor(7, identity), NO_RECORD))!
    expect(await f.repos.vrFillRepo.get(7, booked)).toMatchObject(identity)
    const plain = await f.repos.vrFillRepo.insert(fillFor(7))
    expect(await f.repos.vrFillRepo.get(7, plain)).toMatchObject({ orderType: null, orderedShares: null, orderTime: null })
  })

  test('insertCapture resolves a pendingIndex, lists from a date, and writes nothing on a bad index', async () => {
    const f = makeVrFakes()
    const ids = await f.repos.vrPendingRepo.insertCapture(
      [pendingRow(7, { captureId: 5 }), pendingRow(7, { captureId: 5 })],
      [{ captureId: 5, runId: 7, filledOn: '2026-11-03', side: 'buy', pendingIndex: 1, updates: true }, { captureId: 5, runId: 7, filledOn: '2026-11-09', side: 'sell', fillId: 3 }],
    )
    expect(await f.repos.vrCaptureShownRepo.listForRun(7)).toEqual([
      { captureId: 5, runId: 7, filledOn: '2026-11-03', side: 'buy', fillId: null, pendingId: ids[1]!, updates: true },
      { captureId: 5, runId: 7, filledOn: '2026-11-09', side: 'sell', fillId: 3, pendingId: null, updates: false },
    ])
    expect((await f.repos.vrCaptureShownRepo.listForRun(7, '2026-11-04')).map((r) => r.fillId)).toEqual([3])
    const before = f.pending.length
    await expect(f.repos.vrPendingRepo.insertCapture([pendingRow(7)], [{ captureId: 6, runId: 7, filledOn: '2026-11-03', side: 'buy', pendingIndex: 4 }])).rejects.toThrow()
    expect(f.pending).toHaveLength(before)
    expect(f.shown).toHaveLength(2)
  })
})

describe('fake captureChoiceRepo', () => {
  const q = (chatId = 'c', over: { messageId?: number | null; pinnedRunId?: number | null } = {}) =>
    ({ chatId, messageId: 42, pinnedRunId: null, ...over, image: { base64: 'QUJD', mime: 'image/png' }, receivedOn: '2026-11-01' })
  const clock = { now: new Date('2026-11-01T12:00:00Z') }
  const cutoff = () => new Date(clock.now.getTime() - 24 * 3_600_000)

  test('park and get round-trip chat, message id, pinned run id, image and the day received; askedAt and answer start null', async () => {
    const c = makeChoiceFakes(() => clock.now)
    const id = await c.captureChoiceRepo.park(q('c', { pinnedRunId: 9 }))
    expect(await c.captureChoiceRepo.get(id)).toEqual({
      id, chatId: 'c', messageId: 42, pinnedRunId: 9, image: { base64: 'QUJD', mime: 'image/png' }, receivedOn: '2026-11-01',
      createdAt: '2026-11-01 12:00:00', askedAt: null, answer: null,
    })
    expect(await c.captureChoiceRepo.get(id + 1)).toBeNull()
  })

  test('front is the chat\'s oldest unanswered unexpired row, without the image, and never another chat\'s', async () => {
    const c = makeChoiceFakes(() => clock.now)
    expect(await c.captureChoiceRepo.front('a', cutoff())).toBeNull()
    const first = await c.captureChoiceRepo.park(q('a'))
    const second = await c.captureChoiceRepo.park(q('a'))
    await c.captureChoiceRepo.park(q('b'))
    const front = (await c.captureChoiceRepo.front('a', cutoff()))!
    expect(front).toEqual({ id: first, messageId: 42, pinnedRunId: null, askedAt: null })
    expect('image' in front).toBe(false)
    await c.captureChoiceRepo.answer(first, 'mr', new Date('2000-01-01T00:00:00Z'))
    expect((await c.captureChoiceRepo.front('a', cutoff()))!.id).toBe(second)
    expect(await c.captureChoiceRepo.front('a', new Date(clock.now.getTime() + 1000))).toBeNull()
  })

  test('markAsked stamps askedAt', async () => {
    const c = makeChoiceFakes(() => clock.now)
    const id = await c.captureChoiceRepo.park(q())
    await c.captureChoiceRepo.markAsked(id)
    expect((await c.captureChoiceRepo.get(id))!.askedAt).toBe('2026-11-01 12:00:00')
  })

  test('answer claims once and keeps the image until finish empties it, and two racing answers yield exactly one true', async () => {
    const c = makeChoiceFakes(() => clock.now)
    const id = await c.captureChoiceRepo.park(q())
    const before = (await c.captureChoiceRepo.get(id))!
    expect(await c.captureChoiceRepo.answer(id, 'vr', new Date('2000-01-01T00:00:00Z'))).toBe(true)
    expect(before.image.base64).toBe('QUJD')
    expect(await c.captureChoiceRepo.get(id)).toEqual({ ...before, answer: 'vr' })
    await c.captureChoiceRepo.finish(id)
    const after = (await c.captureChoiceRepo.get(id))!
    expect(after).toEqual({ ...before, answer: 'vr', image: { base64: '', mime: 'image/png' } })
    expect(await c.captureChoiceRepo.answer(id, 'mr', new Date('2000-01-01T00:00:00Z'))).toBe(false)
    expect(await c.captureChoiceRepo.get(id)).toEqual(after)
    const racing = await c.captureChoiceRepo.park(q())
    const results = await Promise.all([c.captureChoiceRepo.answer(racing, 'mr', new Date('2000-01-01T00:00:00Z')), c.captureChoiceRepo.answer(racing, 'cancel', new Date('2000-01-01T00:00:00Z'))])
    expect(results.filter(Boolean)).toHaveLength(1)
  })

  test('listOpen lists unanswered and claimed-unfinished rows in every chat, with their pinned run, and a row created exactly at the cutoff', async () => {
    const c = makeChoiceFakes(() => clock.now)
    expect((await c.captureChoiceRepo.listOpen(cutoff())).length).toBe(0)
    await c.captureChoiceRepo.park(q('a'))
    await c.captureChoiceRepo.park(q('b', { pinnedRunId: 7 }))
    const answered = await c.captureChoiceRepo.park(q('b'))
    await c.captureChoiceRepo.answer(answered, 'mr', new Date('2000-01-01T00:00:00Z'))
    expect((await c.captureChoiceRepo.listOpen(cutoff())).map((r) => r.pinnedRunId)).toEqual([null, 7, null])
    expect((await c.captureChoiceRepo.listOpen(cutoff())).map((r) => r.claimed)).toEqual([false, false, true])
    await c.captureChoiceRepo.finish(answered)
    expect((await c.captureChoiceRepo.listOpen(cutoff())).length).toBe(2)
    expect((await c.captureChoiceRepo.listOpen(clock.now)).length).toBe(2)
    expect((await c.captureChoiceRepo.listOpen(new Date(clock.now.getTime() + 1000))).length).toBe(0)
  })

  test('deleteOlderThan reports unanswered rows per chat and leaves chats with none out', async () => {
    const t = { now: new Date('2026-11-01T00:00:00Z') }
    const c = makeChoiceFakes(() => t.now)
    await c.captureChoiceRepo.park(q('a'))
    await c.captureChoiceRepo.park(q('a'))
    const oldAnsweredA = await c.captureChoiceRepo.park(q('a'))
    const oldAnsweredB = await c.captureChoiceRepo.park(q('b'))
    await c.captureChoiceRepo.answer(oldAnsweredA, 'mr', new Date('2000-01-01T00:00:00Z'))
    await c.captureChoiceRepo.answer(oldAnsweredB, 'cancel', new Date('2000-01-01T00:00:00Z'))
    t.now = new Date('2026-11-05T00:00:00Z')
    const fresh = await c.captureChoiceRepo.park(q('b'))
    expect(await c.captureChoiceRepo.deleteOlderThan(new Date('2026-11-03T00:00:00Z'))).toEqual([{ chatId: 'a', unanswered: 2 }])
    expect(c.choices.map((x) => x.id)).toEqual([fresh])
  })

  test('a deleted row\'s id is not handed out again', async () => {
    const t = { now: new Date('2026-11-01T00:00:00Z') }
    const c = makeChoiceFakes(() => t.now)
    const first = await c.captureChoiceRepo.park(q())
    t.now = new Date('2026-11-05T00:00:00Z')
    await c.captureChoiceRepo.deleteOlderThan(new Date('2026-11-03T00:00:00Z'))
    const second = await c.captureChoiceRepo.park(q())
    expect(second).not.toBe(first)
    expect(await c.captureChoiceRepo.get(first)).toBeNull()
  })
})

describe('fake vrPendingRepo.confirmReplacing checks its records like the real one', () => {
  test('records that do not match the rows are refused before anything is written', async () => {
    const f = makeVrFakes()
    const [a, b] = await f.repos.vrPendingRepo.insertMany([pendingRow(7), pendingRow(7)])
    const none = { decision: null, keepCaptureId: null }
    await expect(f.repos.vrPendingRepo.confirmReplacing({ runId: 7, rowIds: [a!, b!], deleteFillIds: [], fills: [fillFor(7), fillFor(7)], records: [none] })).rejects.toThrow('records')
    expect(f.fills).toEqual([])
    expect(f.pending.map((p) => p.status)).toEqual(['pending', 'pending'])
  })
})
