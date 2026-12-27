import { describe, test, expect, spyOn } from 'bun:test'
import type { ExtractResult } from '@st/ingest'
import { ingestMrCapture, type PendingFillRow } from '../src/domain/mr/booking'
import { book43, D, held43, sellSetup } from './mr-sell-fixture'

describe('ingestMrCapture row flags', () => {
  async function ingest(fills: Extract<ExtractResult, { ok: true }>['fills'], image: string) {
    const { f, deps, runId } = await sellSetup(held43, book43())
    const outcome = await ingestMrCapture(runId, { base64: image, mime: 'image/png' }, { ok: true, fills }, deps)
    return { f, pending: (outcome as { pending: PendingFillRow[] }).pending }
  }
  const sell = { side: 'sell' as const, ticker: 'AAPL', shares: 10, price: '96.50', date: D }

  test('needsBucket is true for an untyped sell among two possible buckets and false for the typed one', async () => {
    const untyped = await ingest([sell], 'FLAG-UNTYPED')
    expect(untyped.pending[0]).toMatchObject({ needsBucket: true, dateAfterToday: false })
    const typed = await ingest([{ ...sell, orderType: '매도/STOP(시장가)', orderPrice: '0.0000' }], 'FLAG-TYPED')
    expect(typed.pending[0]).toMatchObject({ needsBucket: false, dateAfterToday: false })
  })

  test('a fill dated after today is flagged and keeps its date as read; one dated today is not', async () => {
    const buy = { side: 'buy' as const, ticker: 'AAPL', shares: 3, price: '50.00' }
    const { f, pending } = await ingest([{ ...buy, date: '2026-11-13' }, { ...buy, shares: 4, date: D }], 'FLAG-FUTURE')
    expect(pending[0]).toMatchObject({ dateAfterToday: true, filledOn: '2026-11-13', dateRead: true })
    expect(f._stores.pending[0]).toMatchObject({ filledOn: '2026-11-13' })
    expect(pending[1]).toMatchObject({ dateAfterToday: false })
  })

  test('a failing bucket hint still stores the screenshot and returns the rows unflagged', async () => {
    const { f, deps, runId } = await sellSetup(held43, book43())
    f.repos.orderRepo.listForRunFrom = async () => { throw new Error('db down') }
    const logged = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const outcome = await ingestMrCapture(runId, { base64: 'FLAG-HINT-FAILS', mime: 'image/png' }, { ok: true, fills: [sell] }, deps)
      expect((outcome as { pending: PendingFillRow[] }).pending[0]).toMatchObject({ needsBucket: false })
      expect(f._stores.pending).toHaveLength(1)
      expect(f._stores.captureImages).toHaveLength(1)
      expect(logged).toHaveBeenCalledTimes(1)
    } finally {
      logged.mockRestore()
    }
  })

  const buyOn = (shares: number, date: string) => ({ side: 'buy' as const, ticker: 'AAPL', shares, price: '50.00', date })

  test.each<[string, Parameters<typeof ingest>[0], boolean[]]>([
    ['mergeHint marks every buy of a capture holding two buys on one date, and not the sell', [buyOn(3, '2026-11-10'), buyOn(4, '2026-11-10'), sell], [true, true, false]],
    ['mergeHint marks buys on different dates too', [buyOn(3, '2026-11-09'), buyOn(4, '2026-11-10')], [true, true]],
    ['a single buy has no mergeHint', [buyOn(3, D)], [false]],
  ])('%s', async (_name, fills, hints) => {
    const { pending } = await ingest(fills, 'HINT')
    expect(pending.map((r) => r.side)).toEqual(fills.map((x) => x.side))
    expect(pending.map((r) => r.mergeHint)).toEqual(hints)
  })
})
