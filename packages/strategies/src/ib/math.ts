import { roundDiv } from '@st/core/money'
import type { IbFrac, IbSplits } from './types'

const M = 1_000_000n

export function big(name: string, x: number): bigint {
  if (!Number.isSafeInteger(x)) throw new RangeError(`${name} must be a safe integer`)
  return BigInt(x)
}

export function num(x: bigint): number {
  const lim = BigInt(Number.MAX_SAFE_INTEGER)
  if (x > lim || x < -lim) throw new RangeError('value is outside the safe integer range')
  return Number(x)
}

/** The normal daily budget in cents: cash × (N − T)⁻¹, rounded half up; the cash itself when N − T ≤ 1 (and when cash ≤ 0). */
export function ibBudgetCents(cashCents: number, t: IbFrac, splits: IbSplits): number {
  if (cashCents <= 0) return cashCents
  const rest = BigInt(splits) * t.den - t.num
  if (rest <= t.den) return cashCents
  return num(roundDiv(big('cashCents', cashCents) * t.den, rest))
}

export function formatT(t: IbFrac): string {
  const scaled = (t.num * 2000n + t.den) / (2n * t.den)
  const frac = (scaled % 1000n).toString().padStart(3, '0')
  return `${scaled / 1000n}.${frac}`
}

export function cmpFrac(a: IbFrac, whole: number): -1 | 0 | 1 {
  const rhs = big('whole', whole) * a.den
  return a.num < rhs ? -1 : a.num > rhs ? 1 : 0
}

/** `a` against `tenths / 10`, exactly. */
export function cmpTenths(a: IbFrac, tenths: number): -1 | 0 | 1 {
  const lhs = a.num * 10n
  const rhs = big('tenths', tenths) * a.den
  return lhs < rhs ? -1 : lhs > rhs ? 1 : 0
}

export function starPpm(t: IbFrac, splits: IbSplits, volatilityPpm: number): number {
  const nd = BigInt(splits) * t.den
  return num(roundDiv(big('volatilityPpm', volatilityPpm) * (nd - 2n * t.num), nd))
}

export function starPrice(avg: bigint, t: IbFrac, splits: IbSplits, volatilityPpm: number): bigint {
  const nd = BigInt(splits) * t.den
  const c = big('volatilityPpm', volatilityPpm)
  return roundDiv(avg * (M * nd + c * (nd - 2n * t.num)), M * nd * 100n) * 100n
}

export function reverseStarPrice(closes: readonly bigint[]): bigint {
  if (closes.length === 0) throw new RangeError('closes must not be empty')
  let sum = 0n
  for (const c of closes) sum += c
  return roundDiv(sum, BigInt(closes.length) * 100n) * 100n
}

export function reverseExitAbove(avg: bigint, volatilityPpm: number): IbFrac {
  return { num: avg * (M - big('volatilityPpm', volatilityPpm)), den: M }
}

export function splitBand(prevClose: bigint, lastClose: bigint): { ratioNum: number; ratioDen: number } | null {
  if (prevClose <= 0n || lastClose <= 0n) return null
  for (let k = 2; k <= 100; k++) {
    const kb = BigInt(k)
    if (lastClose * 100n >= prevClose * kb * 85n && lastClose * 100n <= prevClose * kb * 115n) return { ratioNum: 1, ratioDen: k }
    if (lastClose * kb * 100n >= prevClose * 85n && lastClose * kb * 100n <= prevClose * 115n) return { ratioNum: k, ratioDen: 1 }
  }
  return null
}

const FRACTIONS: readonly (readonly [number, number])[] = [[3, 2], [2, 3], [5, 4], [4, 5], [5, 2], [2, 5]]

/**
 * A 3-for-2, 2-for-3, 5-for-4, 4-for-5, 5-for-2 or 2-for-5 split within 2% of the price factor: `last × n × 100` within
 * `prev × d × [98, 102]`, the ratios tried in that order; null for none or a price of 0 or below. Read only when splitBand is null.
 */
export function splitFraction(prev: bigint, last: bigint): { ratioNum: number; ratioDen: number } | null {
  if (prev <= 0n || last <= 0n) return null
  for (const [n, d] of FRACTIONS) {
    const lhs = last * BigInt(n) * 100n
    const base = prev * BigInt(d)
    if (lhs >= base * 98n && lhs <= base * 102n) return { ratioNum: n, ratioDen: d }
  }
  return null
}
