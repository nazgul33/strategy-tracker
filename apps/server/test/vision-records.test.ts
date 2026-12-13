import { describe, test, expect, spyOn } from 'bun:test'
import { parseUsd } from '@st/core/money'
import { decisionOf, dropImageIfDone, editedFields, imageRuleDeps, isEditedRead, type ImageRuleDeps } from '../src/domain/vision-records'
import type { CaptureReadRow } from '../src/domain/vision-records-types'

const read = (over: Partial<CaptureReadRow> = {}): CaptureReadRow => ({
  id: 9, visionCallId: 1, captureId: 4, position: 0, side: 'buy', ticker: 'AAPL', shares: 10, price: parseUsd('180.50'), fee: 12, filledOn: '2026-11-04',
  orderType: null, orderPrice: null, orderPriceRead: false, orderedShares: null, orderTime: null, disposition: 'row', pendingStrategy: 'mr', pendingId: 3, correctionId: null,
  cites: null, setAsideUntil: null, legacy: false, sampleExpected: false, createdAt: '2026-11-06 09:00:00', ...over,
})
const final = (over: Partial<Parameters<typeof isEditedRead>[1]> = {}): Parameters<typeof isEditedRead>[1] => ({
  side: 'buy', shares: 10, price: parseUsd('180.50'), filledOn: '2026-11-04', fee: 12, orderPrice: null, ...over,
})

describe('isEditedRead', () => {
  test('identical values are not edited', () => {
    expect(isEditedRead(read(), final(), false)).toBe(false)
  })

  test('a changed side, shares, price, date or order price is edited, and says which', () => {
    expect(editedFields(read(), final({ side: 'sell' }), false)).toEqual(['side'])
    expect(editedFields(read(), final({ shares: 11 }), false)).toEqual(['shares'])
    expect(editedFields(read(), final({ price: parseUsd('180.51') }), false)).toEqual(['price'])
    expect(editedFields(read(), final({ filledOn: '2026-11-05' }), false)).toEqual(['date'])
    expect(editedFields(read({ orderPrice: parseUsd('180.00') }), final({ orderPrice: parseUsd('181.00') }), false)).toEqual(['orderPrice'])
    expect(editedFields(read(), final({ side: 'sell', shares: 1, fee: 3 }), true)).toEqual(['side', 'shares', 'fee'])
  })

  test('prices compare as numbers, not as spelled strings', () => {
    expect(isEditedRead(read({ price: parseUsd('180.5') }), final({ price: parseUsd('180.50') }), false)).toBe(false)
  })

  test('a final with no order price differs from a read that has one, and equal ones do not differ', () => {
    expect(isEditedRead(read({ orderPrice: 1n }), { ...final(), orderPrice: undefined }, false)).toBe(true)
    expect(isEditedRead(read({ orderPrice: 1n }), final({ orderPrice: 1n }), false)).toBe(false)
    expect(isEditedRead(read({ orderPrice: null }), { ...final(), orderPrice: undefined }, false)).toBe(false)
  })

  test('a read with no date: the day the intake gave stays as it is, whatever the final says', () => {
    expect(isEditedRead(read({ filledOn: null }), final({ filledOn: '2026-11-09' }), false)).toBe(false)
    expect(isEditedRead(read({ filledOn: null }), final({ shares: 11 }), false)).toBe(true)
  })

  describe('the fee counts only when a fee was read or the owner set one', () => {
    test('a derived fee is not an edit: no fee read, none set', () => {
      expect(isEditedRead(read({ fee: null }), final({ fee: 7 }), false)).toBe(false)
      expect(isEditedRead(read({ fee: null }), final({ fee: 7, shares: 11 }), false)).toBe(true)
    })

    test('a fee the owner set where none was read is an edit', () => {
      expect(isEditedRead(read({ fee: null }), final({ fee: 7 }), true)).toBe(true)
    })

    test('a fee that was read counts whether or not the owner set one: changed is an edit, the same is not', () => {
      expect(isEditedRead(read({ fee: 12 }), final({ fee: 7 }), false)).toBe(true)
      expect(isEditedRead(read({ fee: 12 }), final({ fee: 12 }), false)).toBe(false)
      expect(isEditedRead(read({ fee: 12 }), final({ fee: 12 }), true)).toBe(false)
    })

    test('a waiting row with its fee cleared (none) against a read fee is an edit; none against none is not', () => {
      expect(isEditedRead(read({ fee: 12 }), { ...final(), fee: null }, true)).toBe(true)
      expect(isEditedRead(read({ fee: null }), { ...final(), fee: null }, false)).toBe(false)
    })
  })
})

describe('decisionOf', () => {
  test('a confirm carries the booked values with the read\'s order price; a reject none', () => {
    const r = read({ orderPrice: 5n })
    expect(decisionOf(r, 7, 'confirmed', { side: 'buy', shares: 4, price: 9n, filledOn: '2026-11-04', fee: 3 }, true)).toEqual({
      readId: 9, captureId: 4, runId: 7, outcome: 'confirmed', feeOverridden: true,
      final: { side: 'buy', shares: 4, price: 9n, filledOn: '2026-11-04', fee: 3, orderPrice: 5n },
    })
    expect(decisionOf(r, 7, 'rejected', null, true)).toEqual({ readId: 9, captureId: 4, runId: 7, outcome: 'rejected', feeOverridden: false, final: null })
  })
})

describe('dropImageIfDone: the one image rule', () => {
  function rule(over: Partial<{ live: boolean; listed: boolean; kept: boolean; sample: boolean; fail: boolean }> = {}) {
    const deleted: number[] = []
    const asked: string[] = []
    const o = { live: false, listed: false, kept: false, sample: false, fail: false, ...over }
    const deps: ImageRuleDeps = {
      liveRows: async () => { asked.push('live'); return o.live },
      listedSetAside: async () => { asked.push('listed'); return o.listed },
      isKept: async () => { asked.push('kept'); return o.kept },
      isSample: async () => { asked.push('sample'); return o.sample },
      deleteImage: async (id) => { if (o.fail) throw new Error('delete-down'); deleted.push(id) },
    }
    return { deps, deleted, asked }
  }

  test('the image is deleted when nothing holds it', async () => {
    const { deps, deleted } = rule()
    await dropImageIfDone(4, deps)
    expect(deleted).toEqual([4])
  })

  test.each([
    ['a waiting row of the capture', { live: true }],
    ['a set-aside read of it that is still listed', { listed: true }],
    ['the keep flag', { kept: true }],
    ['a test sample mark', { sample: true }],
  ])('%s keeps the image', async (_name, over) => {
    const { deps, deleted } = rule(over)
    await dropImageIfDone(4, deps)
    expect(deleted).toEqual([])
  })

  test('a failure is logged, not thrown: the decision is committed already', async () => {
    const err = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await dropImageIfDone(4, rule({ fail: true }).deps)
      expect(String(err.mock.calls[0]!.join(' '))).toContain('delete-down')
    } finally { err.mockRestore() }
  })

  test('imageRuleDeps reads the day for the set-aside rule and asks the strategy\'s own waiting rows', async () => {
    const days: string[] = []
    const deleted: number[] = []
    const deps = imageRuleDeps({
      captureImageRepo: { isKept: async () => false, isSample: async () => false, deleteFor: async (id) => { deleted.push(id) } },
      captureReadRepo: { hasListedSetAside: async (_id, today) => { days.push(today); return false } },
    }, '2026-12-13', async () => false)
    await dropImageIfDone(8, deps)
    expect(days).toEqual(['2026-12-13'])
    expect(deleted).toEqual([8])
  })
})
