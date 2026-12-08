import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { confirmDataOf, fillsSetup, type FillsSetup } from './ib-actions-fixture'
import { A_DAY, A_NEXT, A_START, A_TICKER, order } from './ib-assumed-fixture'
import { FRI, WED } from './ib-assumed-http-fixture'

const CHANGED = t('ib-cycle-ends-changed', 'en')
const TOKENLESS_FC = (s: FillsSetup) => `ib:fc:${s.runId}:${A_DAY}`
const bytes = (data: string) => new TextEncoder().encode(data).length

/** 10 shares booked; Monday's orders sell them all at the close ($34.50): the cycle ends on the morning of 12-08. */
async function sellOut(): Promise<FillsSetup> {
  const s = await fillsSetup()
  await s.fill('buy', 10, 300_000n, A_START)
  await s.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 10)])
  await s.close(A_DAY, 345_000n)
  await s.close(A_NEXT, 330_000n)
  await s.ref(WED, 320_000n)
  return s
}

/** 20 shares bought on 12-02, 10 sold on 12-03; a 1-for-20 split on 12-04 takes what is left. */
async function reverseSplit(): Promise<FillsSetup> {
  const s = await fillsSetup()
  await s.fill('buy', 20, 500_000n, '2026-12-02')
  await s.fill('sell', 10, 600_000n, '2026-12-03', 'quarter')
  await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: FRI, numerator: 1, denominator: 20 }, [])
  return s
}

describe('onIbAction: the Confirm carries the warning\'s token', () => {
  test('the warning\'s Confirm data is ib:fc:<run>:<day>:<12 hex>, at most 40 bytes; pressing it books', async () => {
    const s = await sellOut()
    await s.press(A_DAY)
    const data = confirmDataOf(s.messages[0]!)
    expect(data).toMatch(new RegExp(`^ib:fc:${s.runId}:${A_DAY}:[0-9a-f]{12}$`))
    expect(bytes(data)).toBeLessThanOrEqual(40)
    // The largest run id still fits Telegram's 64 bytes.
    expect(bytes(`ib:fc:2147483647:${A_DAY}:${data.split(':')[4]}`)).toBeLessThanOrEqual(40)
    await s.pressData(data)
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    expect(s.marks()).toEqual([[A_DAY, 'assumed']])
    expect(s.messages[1]!.text).toBe('Tq  TQQQ — Booked as assumed: 2026-12-07 (1 fill).')
  })

  test('a Confirm without a token (sent before the deploy) books nothing and answers the warning again with the changed line and a new keyboard', async () => {
    const s = await sellOut()
    await s.press(A_DAY)
    const stored = s.stored()
    await s.pressData(TOKENLESS_FC(s))
    expect(s.stored()).toEqual(stored)
    expect(s.messages).toHaveLength(2)
    const again = s.messages[1]!
    expect(again.text.startsWith(`${CHANGED}\n`)).toBe(true)
    expect(again.text.slice(CHANGED.length + 1)).toBe(s.messages[0]!.text)
    expect(confirmDataOf(again)).toBe(confirmDataOf(s.messages[0]!))
    expect(confirmDataOf(again)).toMatch(/^ib:fc:\d+:2026-12-07:[0-9a-f]{12}$/)
    // The new keyboard's Confirm books.
    await s.pressData(confirmDataOf(again))
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })

  test('a Confirm pressed after a fill changed the book: nothing booked, the changed warning with the new token', async () => {
    // Friday's buy of 2 is assumed filled, and Monday's market-on-close sell takes all 12: the warning lists both days.
    const s = await fillsSetup()
    await s.fill('buy', 10, 300_000n, A_START)
    await s.sent(FRI, [order('buy', 'loc', 'main', 320_000n, 2)])
    await s.close(FRI, 310_000n)
    await s.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 12)])
    await s.close(A_DAY, 345_000n)
    await s.close(A_NEXT, 330_000n)
    await s.ref(WED, 320_000n)
    await s.press(A_DAY)
    const old = confirmDataOf(s.messages[0]!)
    expect(s.messages[0]!.text).toContain(`${FRI}: Buy 2 sh`)
    // The owner books Friday's fill by hand after the warning went out: ending the cycle now books only Monday.
    await s.fill('buy', 2, 310_000n, FRI, 'main')
    await s.mark(FRI)
    const stored = s.stored()
    await s.pressData(old)
    expect(s.stored()).toEqual(stored)
    expect(s.f.ib.cycles).toHaveLength(1)
    expect(s.messages).toHaveLength(2)
    const again = s.messages[1]!
    expect(again.text.startsWith(`${CHANGED}\n`)).toBe(true)
    expect(again.text).not.toContain(`${FRI}: Buy`)
    expect(again.text).toContain(`${A_DAY}: Sell 12 sh @ $34.50 (quarter sell)`)
    const fresh = confirmDataOf(again)
    expect(fresh).toMatch(new RegExp(`^ib:fc:${s.runId}:${A_DAY}:[0-9a-f]{12}$`))
    expect(fresh).not.toBe(old)
    // The new token books what the changed warning showed.
    await s.pressData(fresh)
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })

  test('ib:sc: carries the token the same way', async () => {
    const s = await reverseSplit()
    await s.pressData(`ib:s:${s.runId}:${FRI}`)
    const data = confirmDataOf(s.messages[0]!)
    expect(data).toMatch(new RegExp(`^ib:sc:${s.runId}:${FRI}:[0-9a-f]{12}$`))
    expect(bytes(data)).toBeLessThanOrEqual(40)
    expect(s.messages[0]!.text.startsWith(CHANGED)).toBe(false)

    // Sent before the deploy: no token, so nothing is booked and the warning comes again, changed, with a keyboard that books.
    await s.pressData(`ib:sc:${s.runId}:${FRI}`)
    expect(s.f.ib.corrections).toEqual([])
    expect(s.messages).toHaveLength(2)
    expect(s.messages[1]!.text).toBe(`${CHANGED}\n${s.messages[0]!.text}`)
    expect(confirmDataOf(s.messages[1]!)).toBe(data)

    await s.pressData(data)
    expect(s.f.ib.corrections).toHaveLength(1)
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })

  test.each(['ZZZZZZZZZZZZ', 'ABCDEF012345', 'abcdef0123456', 'abcdef01234'])('a Confirm with the malformed token %j books nothing and answers ib-settle-failed', async (bad) => {
    const s = await sellOut()
    await s.press(A_DAY)
    const stored = s.stored()
    await s.pressData(`${TOKENLESS_FC(s)}:${bad}`)
    expect(s.stored()).toEqual(stored)
    expect(s.messages[1]!.text).toBe(t('ib-settle-failed', 'en'))
  })
})
