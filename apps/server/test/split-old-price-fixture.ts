// For the cases about a price of the split's day in the terms from before the split, on `allWorld`.
import { expect } from 'bun:test'
import type { SplitEvent } from '@st/market-data'
import { roundDiv } from '@st/core/money'
import { CLOSE, HALVED, SPLIT, TODAY, allWorld, type AllWorld } from './split-pause-all-fixture'

export const NEW_LIST = 'New orders for today'
export const NOT_SENT = 'The new list for today was not sent.'
const JUMP = ['A price check compared', 'like a stock split']
export const SENT = { ok: true, today: { kind: 'sent', same: false } }
export const none = (why: string) => ({ ok: true, today: { kind: 'none', why } })

export const ratio = (numerator: number, denominator: number): SplitEvent => ({ date: TODAY, numerator, denominator })
/** The close of the trading day before in the terms of `split`. */
export const newClose = (split: SplitEvent) => roundDiv(CLOSE * BigInt(split.denominator), BigInt(split.numerator))
/** A split, a price of today in its terms, and the shares that 30 become. */
export const FORWARD = { name: 'a 2-for-1', split: SPLIT, price: HALVED, shares: 60 }
export const THREE_FOR_TWO = { name: 'a 3-for-2', split: ratio(3, 2), price: 801_000n, shares: 45 }
export const REVERSE = { name: 'a reverse 1-for-10', split: ratio(1, 10), price: 12_020_000n, shares: 3 }

export const price = (x: AllWorld) => x.w.f.ib.refs.find((r) => r.tradeDate === TODAY)?.price ?? null
/** The messages of a day's second list; one with the same orders as the list before begins with "Nothing changed". */
export const newLists = (x: AllWorld) => x.sent.filter((s) => s.text.includes(NEW_LIST) || s.text.startsWith('Nothing changed.'))
export const jumps = (x: AllWorld) => x.sent.filter((s) => JUMP.some((words) => s.text.includes(words)))
export const lists = (x: AllWorld) => x.w.f.ib.logs.filter((l) => l.kind === 'morning')
export const detail = async (x: AllWorld, id: number) => (await x.req('GET', `/ib/runs/${id}`)).body
export const resume = async (x: AllWorld, id: number, hm = '11:00') => {
  x.setClock(hm)
  return (await x.req('PATCH', `/ib/runs/${id}`, { status: 'active' })).body
}
export const found = async (x: AllWorld, id: number) => (await x.events(id)).map((e) => e.found)

/** The provider from the record on: the close is in the new terms and the price of today is `now`; then the recorder records the split. */
export async function record(x: AllWorld, split: SplitEvent, now: bigint | null) {
  x.provider.close = newClose(split)
  x.provider.price = now
  x.provider.listed = [split]
  await x.deps.recordSplits!('TQQQ', [split])
}

/** An IB run holding 30 shares, its list sent at 04:31 on a price in the old terms; the clock then reads 10:45. */
export async function sentOnOld() {
  const x = allWorld()
  const run = await x.run('ib')
  x.stored()
  x.provider.price = CLOSE
  await x.ib('04:31')
  expect([price(x), lists(x).length]).toEqual([CLOSE, 1])
  x.setClock('10:45')
  return { x, run }
}
