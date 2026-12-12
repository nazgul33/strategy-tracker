import { describe, test, expect } from 'bun:test'
import { DomainError } from '@st/core'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { IbNotFoundError } from '../src/domain/ib/booking'
import { confirmIbPending, dropImageIfDone, editIbPending, listIbPending, rejectIbPending } from '../src/domain/ib/pending'
import { A_DAY, A_NEXT, A_START, A_TICKER, DAY_ORDERS, assumedSetup } from './ib-assumed-fixture'
import { seenOf } from './ib-pending-confirm-fixture'
import { decide, decideReject } from './ib-review-fixture'
import { nyNow } from './ny-now-fixture'

const NOW = nyNow(A_NEXT, '10:00')
const GOOD = { side: 'sell', shares: 4, price: '36.20', fee: '0.50', filledOn: A_DAY }

async function setup() {
  const s = await assumedSetup()
  const run = (await s.f.repos.ibRunRepo.get(s.runId))!
  const deps = { repos: s.f.repos, now: NOW }
  const status = async (id: number) => (await s.f.repos.ibPendingRepo.get(s.runId, id))!.status
  const stored = (id: number) => s.f.repos.ibPendingRepo.get(s.runId, id)
  return { ...s, run, deps, status, stored }
}

const code = async (p: Promise<unknown>) => {
  try { await p } catch (e) { return e instanceof DomainError ? e.kind : e }
  return 'resolved'
}

const quietly = async (fn: () => Promise<void>): Promise<string[]> => {
  const log = console.error
  const lines: string[] = []
  console.error = (...a: unknown[]) => { lines.push(a.map(String).join(' ')) }
  try { await fn() } finally { console.error = log }
  return lines
}

describe('listIbPending', () => {
  test('lists the waiting rows by day then id with their labels and the order each matches', async () => {
    const t = await setup()
    await t.sent(A_DAY, DAY_ORDERS)
    await t.close(A_DAY, 310_200n, 318_000n)
    const late = await t.pending({ filledOn: A_NEXT, captureId: 8 }, false)
    const exact = await t.pending({ orderPrice: 314_000n })
    const loose = await t.pending({ side: 'sell', shares: 2, price: 362_000n }, false)
    const done = await t.pending({ filledOn: '2026-12-04' }, false)
    await rejectIbPending(t.run, done, t.deps)
    const rows = await listIbPending(t.run, t.deps)
    expect(rows.map((r) => [r.id, r.label])).toEqual([[exact, 'as-expected'], [loose, 'not-expected'], [late, 'no-orders']])
    expect(rows[0]).toEqual({
      id: exact, captureId: 7, side: 'buy', shares: 12, price: 310_200n, fee: null, filledOn: A_DAY, dateRead: true, dupPrice: null, orderPrice: 314_000n,
      createdAt: expect.any(String), dateAfterToday: false, hasImage: true, imageKept: false, label: 'as-expected', edited: false, cycleClosed: false,
      orderKind: null, bookKind: 'main', settledByHand: false, grownFrom: null,
      order: { side: 'buy', type: 'loc', kind: 'main', price: 314_000n, shares: 12, outcome: 'filled', fillPrice: 310_200n },
    })
    expect(rows[1]!.order).toBeNull()
    expect(rows[2]!.order).toBeNull()
  })

  test('a row that only differs names the order it matches with the outcome of that order', async () => {
    const t = await setup()
    await t.sent(A_DAY, DAY_ORDERS)
    await t.close(A_DAY, 310_200n, 318_000n)
    const id = await t.pending({ shares: 10, orderPrice: 305_500n })
    const [row] = await listIbPending(t.run, t.deps)
    expect(row).toMatchObject({ id, label: 'differs', order: { kind: 'average', price: 305_500n, shares: 12, outcome: 'not-filled', fillPrice: null } })
  })

  test('a row dated after today is flagged', async () => {
    const t = await setup()
    await t.pending({ filledOn: '2026-12-09' })
    await t.pending({ filledOn: A_NEXT, captureId: 8 }, false)
    expect((await listIbPending(t.run, t.deps)).map((r) => [r.filledOn, r.dateAfterToday])).toEqual([[A_NEXT, false], ['2026-12-09', true]])
  })

  test('hasImage follows the stored screenshots', async () => {
    const t = await setup()
    await t.pending()
    await t.pending({ shares: 3, captureId: 8 }, false)
    expect((await listIbPending(t.run, t.deps)).map((r) => [r.captureId, r.hasImage])).toEqual([[7, true], [8, false]])
    t.f.captureImages.length = 0
    expect((await listIbPending(t.run, t.deps)).map((r) => r.hasImage)).toEqual([false, false])
  })

  test('imageKept is true for the rows of a kept screenshot, false for another capture and for a row whose image is gone', async () => {
    const t = await setup()
    await t.sent(A_DAY, DAY_ORDERS)
    await t.close(A_DAY, 310_200n, 318_000n)
    const first = await t.pending({ orderPrice: 314_000n })
    const sibling = await t.pending({ shares: 3, price: 320_000n, filledOn: A_NEXT }, false)
    await t.pending({ shares: 5, captureId: 8 })
    await t.pending({ shares: 6, captureId: 9 }, false)
    const kept = () => listIbPending(t.run, t.deps).then((rows) => rows.map((r) => [r.captureId, r.hasImage, r.imageKept]))
    expect(await kept()).toEqual([[7, true, false], [8, true, false], [9, false, false], [7, true, false]])
    await confirmIbPending(t.run, first, t.deps, await seenOf(t, first), true)
    expect(await kept()).toEqual([[8, true, false], [9, false, false], [7, true, true]])
    expect((await listIbPending(t.run, t.deps)).find((r) => r.id === sibling)!.imageKept).toBe(true)
    t.f.captureImages.length = 0
    expect((await kept()).map((r) => r[2])).toEqual([false, false, false])
  })

  test('a day with orders and no stored close is not checked; a run with nothing waiting lists nothing', async () => {
    const t = await setup()
    expect(await listIbPending(t.run, t.deps)).toEqual([])
    await t.sent(A_DAY, DAY_ORDERS)
    await t.pending()
    expect((await listIbPending(t.run, t.deps)).map((r) => [r.label, r.order])).toEqual([['not-checked', null]])
  })

  test('a fresh row lists as not edited, and an edit of its price makes it edited', async () => {
    const t = await setup()
    const id = await t.pending()
    expect((await listIbPending(t.run, t.deps)).map((r) => [r.id, r.edited])).toEqual([[id, false]])
    await editIbPending(t.run, id, { side: 'buy', shares: 12, price: '31.03', fee: '', filledOn: A_DAY }, t.deps)
    expect((await listIbPending(t.run, t.deps)).map((r) => [r.id, r.edited])).toEqual([[id, true]])
  })

  test('an undated row left as it came is not edited', async () => {
    const t = await setup()
    const id = await t.pending({ dateRead: false })
    expect((await listIbPending(t.run, t.deps)).map((r) => [r.id, r.edited])).toEqual([[id, false]])
    await editIbPending(t.run, id, { side: 'buy', shares: 12, price: '31.02', fee: '', filledOn: A_DAY }, t.deps)
    expect((await listIbPending(t.run, t.deps)).map((r) => [r.id, r.edited])).toEqual([[id, false]])
  })

  test('a row from before the snapshot is never edited, and the view carries no detected value', async () => {
    const t = await setup()
    await t.pending({ shares: 99 })
    const repo = t.f.repos.ibPendingRepo
    const legacy = async (...a: Parameters<typeof repo.listForRun>) =>
      (await repo.listForRun(...a)).map((r) => ({ ...r, detectedAt: null, detectedSide: null, detectedShares: null, detectedPrice: null, detectedFee: null, detectedFilledOn: null }))
    const deps = { ...t.deps, repos: { ...t.deps.repos, ibPendingRepo: { ...repo, listForRun: legacy } } }
    const [view] = await listIbPending(t.run, deps)
    expect(view!.edited).toBe(false)
    expect(Object.keys(view!).filter((k) => k.startsWith('detected'))).toEqual([])
  })
})

describe('editIbPending', () => {
  test('changes side, shares, price, fee and date and keeps dateRead, dupPrice and orderPrice', async () => {
    const t = await setup()
    const id = await t.pending({ dupPrice: 310_300n, dateRead: false, orderPrice: 314_000n, fee: 32 })
    await editIbPending(t.run, id, { ...GOOD, filledOn: A_NEXT }, t.deps)
    expect(await t.stored(id)).toMatchObject({
      side: 'sell', shares: 4, price: 362_000n, fee: 50, filledOn: A_NEXT, dupPrice: 310_300n, dateRead: false, orderPrice: 314_000n, status: 'pending', captureId: 7,
    })
  })

  test('an edited order-price-less row is labelled again by its new side and shares', async () => {
    const t = await setup()
    await t.sent(A_DAY, DAY_ORDERS)
    await t.close(A_DAY, 335_000n, 340_000n)
    const id = await t.pending({ side: 'buy', shares: 25 })
    expect((await listIbPending(t.run, t.deps))[0]).toMatchObject({ label: 'not-expected', order: null })
    await editIbPending(t.run, id, { ...GOOD, shares: 25, price: '33.50' }, t.deps)
    expect((await listIbPending(t.run, t.deps))[0]).toMatchObject({ label: 'as-expected', order: { side: 'sell', kind: 'quarter', shares: 25, outcome: 'filled' } })
  })

  test('an empty, null or absent fee is stored as null', async () => {
    const t = await setup()
    const id = await t.pending({ fee: 32 })
    for (const fee of ['', null, undefined]) {
      await editIbPending(t.run, id, { ...GOOD, fee: '1.00' }, t.deps)
      expect((await t.stored(id))!.fee).toBe(100)
      await editIbPending(t.run, id, { ...GOOD, fee }, t.deps)
      expect((await t.stored(id))!.fee).toBeNull()
    }
  })

  test('accepts a date after today', async () => {
    const t = await setup()
    const id = await t.pending()
    await editIbPending(t.run, id, { ...GOOD, filledOn: '2026-12-20' }, t.deps)
    expect((await t.stored(id))!.filledOn).toBe('2026-12-20')
  })

  const bad: [string, Record<string, unknown>][] = [
    ['invalid-side', { side: 'hold' }], ['invalid-side', { side: undefined }],
    ['invalid-shares', { shares: 0 }], ['invalid-shares', { shares: 1.5 }], ['invalid-shares', { shares: '3' }], ['invalid-shares', { shares: 2_147_483_648 }],
    ['invalid-price', { price: '0' }], ['invalid-price', { price: 'abc' }], ['invalid-price', { price: '1.23456' }], ['invalid-price', { price: 36.2 }],
    ['invalid-fee', { fee: '-1' }], ['invalid-fee', { fee: 'x' }], ['invalid-fee', { fee: 1 }], ['invalid-fee', { fee: '21474836.48' }],
    ['invalid-date', { filledOn: '2026/12/01' }], ['invalid-date', { filledOn: '2026-13-45' }], ['invalid-date', { filledOn: undefined }],
  ]
  for (const [c, patch] of bad) {
    test(`${c} for ${JSON.stringify(patch)}`, async () => {
      const t = await setup()
      const id = await t.pending()
      expect(await code(editIbPending(t.run, id, { ...GOOD, ...patch }, t.deps))).toBe(c)
      expect(await t.stored(id)).toMatchObject({ side: 'buy', shares: 12, price: 310_200n })
    })
  }

  test('a body that is not an object is invalid-side', async () => {
    const t = await setup()
    const id = await t.pending()
    for (const body of [null, 'x', 5, undefined]) expect(await code(editIbPending(t.run, id, body, t.deps))).toBe('invalid-side')
  })
})

describe('a row that is not waiting', () => {
  test('edit and reject of a confirmed or rejected row answer ib-not-pending', async () => {
    const t = await setup()
    const rejected = await t.pending()
    const confirmed = await t.pending({ shares: 3 }, false)
    await rejectIbPending(t.run, rejected, t.deps)
    await t.f.repos.ibPendingRepo.confirm(t.runId, confirmed, { runId: t.runId, side: 'buy', shares: 3, price: 310_200n, fee: 0, filledOn: A_DAY, source: 'capture', orderKind: null, orderPrice: null }, decide(t.runId, confirmed))
    for (const id of [rejected, confirmed]) {
      expect(await code(editIbPending(t.run, id, GOOD, t.deps))).toBe('ib-not-pending')
      expect(await code(rejectIbPending(t.run, id, t.deps))).toBe('ib-not-pending')
    }
    expect(await t.status(rejected)).toBe('rejected')
    expect(await t.status(confirmed)).toBe('confirmed')
  })

  test('a write that finds the row decided meanwhile answers ib-not-pending', async () => {
    const t = await setup()
    const id = await t.pending()
    t.f.repos.ibPendingRepo.update = async () => false
    expect(await code(editIbPending(t.run, id, GOOD, t.deps))).toBe('ib-not-pending')
    t.f.repos.ibPendingRepo.reject = async () => false
    expect(await code(rejectIbPending(t.run, id, t.deps))).toBe('ib-not-pending')
    expect(await t.status(id)).toBe('pending')
    expect(t.f.captureImages).toHaveLength(1)
  })

  test('an unknown id and another run\'s id are not found, even for a bad body', async () => {
    const t = await setup()
    const other = await t.f.repos.ibRunRepo.create({ ...defaultIbSettings(A_TICKER, 1_000_000), ticker: A_TICKER, name: 'other', costPpm: 700, startDate: A_START })
    const [foreign] = await t.f.repos.ibPendingRepo.insertMany([{ runId: other, captureId: 9, side: 'buy', shares: 1, price: 10_000n, fee: 0, filledOn: A_DAY, dateRead: true, dupPrice: null, orderPrice: null }])
    for (const id of [999, foreign!]) {
      expect(await code(editIbPending(t.run, id, { side: 'x' }, t.deps))).toBeInstanceOf(IbNotFoundError)
      expect(await code(rejectIbPending(t.run, id, t.deps))).toBeInstanceOf(IbNotFoundError)
    }
    expect((await t.f.repos.ibPendingRepo.get(other, foreign!))!.status).toBe('pending')
  })
})

describe('rejectIbPending', () => {
  test('keeps the row as rejected and deletes the screenshot when no other row of it waits', async () => {
    const t = await setup()
    const id = await t.pending()
    await rejectIbPending(t.run, id, t.deps)
    expect(await t.status(id)).toBe('rejected')
    expect(t.f.captureImages).toHaveLength(0)
    expect(await t.f.repos.ibPendingRepo.hasAnyForCapture(7)).toBe(true)
    expect(await t.f.repos.ibFillRepo.listForRun(t.runId)).toHaveLength(0)
  })

  test('the screenshot stays while another row of it waits', async () => {
    const t = await setup()
    const a = await t.pending()
    const b = await t.pending({ shares: 3 }, false)
    await rejectIbPending(t.run, a, t.deps)
    expect(t.f.captureImages).toHaveLength(1)
    await rejectIbPending(t.run, b, t.deps)
    expect(t.f.captureImages).toHaveLength(0)
  })

  test('a failing image delete is logged and the reject stands', async () => {
    const t = await setup()
    const id = await t.pending()
    t.f.repos.captureImageRepo.deleteFor = async () => { throw new Error('db down') }
    const lines = await quietly(() => rejectIbPending(t.run, id, t.deps))
    expect(await t.status(id)).toBe('rejected')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('db down')
  })

  test('a failing waiting-rows check is logged as well', async () => {
    const t = await setup()
    const id = await t.pending()
    t.f.repos.ibPendingRepo.hasPendingForCapture = async () => { throw new Error('db down') }
    const lines = await quietly(() => rejectIbPending(t.run, id, t.deps))
    expect(await t.status(id)).toBe('rejected')
    expect(lines).toHaveLength(1)
  })
})

describe('dropImageIfDone', () => {
  test('deletes the screenshot only when none of its rows waits, and never rejects', async () => {
    const t = await setup()
    await t.pending()
    await dropImageIfDone(7, t.deps)
    expect(t.f.captureImages).toHaveLength(1)
    const first = (await t.f.repos.ibPendingRepo.listForRun(t.runId))[0]!.id
    await t.f.repos.ibPendingRepo.reject(t.runId, first, decideReject(t.runId, first))
    await dropImageIfDone(7, t.deps)
    expect(t.f.captureImages).toHaveLength(0)
  })
})
