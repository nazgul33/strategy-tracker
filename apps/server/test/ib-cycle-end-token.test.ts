import { describe, expect, test } from 'bun:test'
import { acceptsEnd, bookDays, cycleEndsError, endToken, endsCycleAfter, horizonOf, type IbEnds } from '../src/domain/ib/cycle-end'
import { IbCycleEndsError, readAccept } from '../src/domain/ib/write-errors'
import { A_DAY, A_NEXT, A_START, assumedSetup, latestCycle, order } from './ib-assumed-fixture'

const WED = '2026-12-09'
const THU = '2026-12-10'
const BOOK = [{ date: '2026-12-08', fills: [{ side: 'buy' as const, kind: 'main', shares: 3, price: 600_000n }] }]
const HEX12 = /^[0-9a-f]{12}$/

describe('endToken', () => {
  test('is 12 lowercase hex, the same for the same end, and differs by endsOn, seq, a day, a fill', () => {
    const token = endToken('2026-12-10', 2, BOOK)
    expect(token).toMatch(HEX12)
    expect(endToken('2026-12-10', 2, structuredClone(BOOK))).toBe(token)
    expect(endToken('2026-12-11', 2, BOOK)).not.toBe(token)
    expect(endToken('2026-12-10', 3, BOOK)).not.toBe(token)
    expect(endToken('2026-12-10', 2, [{ ...BOOK[0]!, date: '2026-12-09' }])).not.toBe(token)
    expect(endToken('2026-12-10', 2, [{ ...BOOK[0]!, fills: [{ ...BOOK[0]!.fills[0]!, shares: 4 }] }])).not.toBe(token)
    expect(endToken('2026-12-10', 2, [{ ...BOOK[0]!, fills: [{ ...BOOK[0]!.fills[0]!, price: 600_001n }] }])).not.toBe(token)
    expect(endToken('2026-12-10', 2, [])).toMatch(HEX12)
  })
})

describe('acceptsEnd', () => {
  const end: IbEnds = { endsOn: '2026-12-10', seq: 2, book: [], leaves: [] }
  const token = endToken(end.endsOn, end.seq, bookDays(end.book))

  test('true accepts; an equal token accepts; another string, undefined and {} do not', () => {
    expect(acceptsEnd({ acceptCycleEnd: true }, end)).toBe(true)
    expect(acceptsEnd({ acceptCycleEnd: token }, end)).toBe(true)
    expect(acceptsEnd({ acceptCycleEnd: token === 'aaaaaaaaaaaa' ? 'bbbbbbbbbbbb' : 'aaaaaaaaaaaa' }, end)).toBe(false)
    expect(acceptsEnd(undefined, end)).toBe(false)
    expect(acceptsEnd({}, end)).toBe(false)
  })

  test('cycleEndsError carries the book as days, the token and the leaves', () => {
    const e = cycleEndsError({ ...end, leaves: ['2026-12-10'] })
    expect(e).toBeInstanceOf(IbCycleEndsError)
    expect(e).toMatchObject({ endsOn: '2026-12-10', seq: 2, book: [], token, leaves: ['2026-12-10'] })
  })
})

describe('readAccept', () => {
  test('a 12-hex string is read; true, an upper-case or 11-character string, a number are not; acceptCycleEndOn only as a date', () => {
    expect(readAccept({ acceptCycleEnd: 'abcdef012345' })).toEqual({ acceptCycleEnd: 'abcdef012345' })
    expect(readAccept({ acceptCycleEnd: true })).toEqual({})
    expect(readAccept({ acceptCycleEnd: 'ABCDEF012345' })).toEqual({})
    expect(readAccept({ acceptCycleEnd: 'abcdef01234' })).toEqual({})
    expect(readAccept({ acceptCycleEnd: 'abcdef0123456' })).toEqual({})
    expect(readAccept({ acceptCycleEnd: 123456789012 })).toEqual({})
    expect(readAccept({ acceptCycleEndOn: '2026-12-08' })).toEqual({ acceptCycleEndOn: '2026-12-08' })
    expect(readAccept({ acceptCycleEndOn: 'x' })).toEqual({})
    expect(readAccept({ acceptEarlyLoss: true })).toEqual({ acceptEarlyLoss: true })
    expect(readAccept({ acceptEarlyLoss: 'true' })).toEqual({})
    expect(readAccept(null)).toEqual({})
  })
})

describe('ends.leaves', () => {
  test('lists the sent trade dates on or after the end morning, ascending, once each', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 10, 300_000n, A_START)
    await s.sent('2026-12-04', [order('buy', 'loc', 'main', 290_000n, 2)])
    await s.close('2026-12-04', 310_000n)
    await s.sent(THU, [order('buy', 'loc', 'main', 290_000n, 2)])
    await s.sent(WED, [order('buy', 'loc', 'main', 290_000n, 2)])
    await s.sent(WED, [order('buy', 'loc', 'main', 290_000n, 2)], { kind: 'resend' })
    await s.sent(A_NEXT, [order('buy', 'loc', 'main', 290_000n, 2)])
    await s.fill('sell', 10, 345_000n, A_DAY, 'quarter')
    const parts = await s.partsAt(THU)
    const end = endsCycleAfter(parts, latestCycle(parts), horizonOf(THU, [A_DAY]), null)
    expect(end).toMatchObject({ ends: { endsOn: A_NEXT, leaves: [A_NEXT, WED, THU] } })
  })

  test('is empty when nothing was sent on or after the end morning', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 10, 300_000n, A_START)
    await s.fill('sell', 10, 345_000n, A_DAY, 'quarter')
    const parts = await s.partsAt(WED)
    expect(endsCycleAfter(parts, latestCycle(parts), horizonOf(WED, [A_DAY]), null)).toMatchObject({ ends: { endsOn: A_NEXT, leaves: [] } })
  })
})
