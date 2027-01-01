import type { ISODate } from '@st/core'
import { defaultIbSettings, reverseFits, type IbSettings, type IbSplits, type IbTakeProfitType } from '@st/strategies/infinite-buying'
import { isValidCostPpm } from '../ppm'
import { normTicker } from '../ticker'
import { isInt32, INT32_MAX } from '../int32'
import type { IbRunRow, NewIbRun } from './repo-types'

export class IbBadInput extends Error {
  constructor(readonly field: string) {
    super(`invalid ${field}`)
  }
}

const MAX_NAME = 128
const MAX_TICKER = 16
const present = (v: unknown) => v !== undefined
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''

function intIn(field: string, v: unknown, min: number, max: number): number {
  if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) throw new IbBadInput(field)
  return v as number
}

/** Throws IbBadInput('reverseAboveTenths') unless the value is null/undefined or fits every one of `splits`. */
export function checkReverseFits(tenths: number | null | undefined, splits: readonly IbSplits[]): void {
  if (tenths === null || tenths === undefined) return
  if (!splits.every((n) => reverseFits(tenths, n))) throw new IbBadInput('reverseAboveTenths')
}

/**
 * `defaults` fills the settings a body leaves out; with null every setting and the fee rate are required, except the two reverse
 * settings: `reverseAboveTenths` is carried only when the body (or the defaults) has it, null meaning N − 1, and must fit the body's splits;
 * `reverseOnPrice` is carried only when present and must then be a boolean.
 */
export function parseIbSettings(body: any, defaults: IbSettings | null): { settings: IbSettings; costPpm: number | undefined } {
  const pick = (k: keyof IbSettings): unknown => (present(body?.[k]) || defaults === null ? body?.[k] : defaults[k])
  const splits = pick('splits')
  if (splits !== 20 && splits !== 30 && splits !== 40) throw new IbBadInput('splits')
  const poolCents = intIn('poolCents', pick('poolCents'), splits, INT32_MAX)
  const volatilityPpm = intIn('volatilityPpm', pick('volatilityPpm'), 1, 999_999)
  const takeProfitPpm = intIn('takeProfitPpm', pick('takeProfitPpm'), 1, 5_000_000)
  const takeProfitType = pick('takeProfitType')
  if (takeProfitType !== 'normal' && takeProfitType !== 'loc') throw new IbBadInput('takeProfitType')
  const acceptancePpm = intIn('acceptancePpm', pick('acceptancePpm'), 1, 999_999)
  const firstBigPpm = intIn('firstBigPpm', pick('firstBigPpm'), 0, acceptancePpm)
  const midBigPpm = intIn('midBigPpm', pick('midBigPpm'), 0, acceptancePpm)
  const ladderCoverPpm = intIn('ladderCoverPpm', pick('ladderCoverPpm'), 1, 999_999)
  const ladderMaxRows = intIn('ladderMaxRows', pick('ladderMaxRows'), 0, 30)
  const compounding = pick('compounding')
  if (typeof compounding !== 'boolean') throw new IbBadInput('compounding')
  const reverse = pick('reverseAboveTenths')
  if (reverse !== undefined && reverse !== null && typeof reverse !== 'number') throw new IbBadInput('reverseAboveTenths')
  checkReverseFits(reverse, [splits])
  const onPrice = pick('reverseOnPrice')
  if (onPrice !== undefined && typeof onPrice !== 'boolean') throw new IbBadInput('reverseOnPrice')
  let costPpm: number | undefined
  if (present(body?.costPpm)) {
    if (!isValidCostPpm(body.costPpm)) throw new IbBadInput('costPpm')
    costPpm = body.costPpm
  } else if (defaults === null) {
    throw new IbBadInput('costPpm')
  }
  return {
    settings: {
      splits: splits as IbSplits, poolCents, volatilityPpm, takeProfitPpm, takeProfitType: takeProfitType as IbTakeProfitType, acceptancePpm,
      firstBigPpm, midBigPpm, ladderCoverPpm, ladderMaxRows, compounding,
      ...(reverse === undefined ? {} : { reverseAboveTenths: reverse }),
      ...(onPrice === undefined ? {} : { reverseOnPrice: onPrice }),
    },
    costPpm,
  }
}

const SETTING_KEYS = [
  'splits', 'poolCents', 'volatilityPpm', 'takeProfitPpm', 'takeProfitType', 'acceptancePpm', 'firstBigPpm', 'midBigPpm', 'ladderCoverPpm',
  'ladderMaxRows', 'compounding', 'reverseAboveTenths', 'reverseOnPrice', 'costPpm',
] as const

/**
 * A settings body over a stored run: a field the body leaves out keeps the run's value, the fee rate included (`costPpm` undefined: it is not
 * written). The two reverse keys stay absent unless the body has them, so a body without them never moves a change row. A body carrying none
 * of the settings is IbBadInput('settings').
 */
export function parseIbSettingsPatch(body: any, run: IbRunRow): { settings: IbSettings; costPpm: number | undefined } {
  if (!SETTING_KEYS.some((k) => present(body?.[k]))) throw new IbBadInput('settings')
  const { reverseAboveTenths: _t, reverseOnPrice: _p, ...kept } = run
  return parseIbSettings(body, defaultsOf(kept))
}

function defaultsOf(r: IbSettings): IbSettings {
  return {
    splits: r.splits, poolCents: r.poolCents, volatilityPpm: r.volatilityPpm, takeProfitPpm: r.takeProfitPpm, takeProfitType: r.takeProfitType,
    acceptancePpm: r.acceptancePpm, firstBigPpm: r.firstBigPpm, midBigPpm: r.midBigPpm, ladderCoverPpm: r.ladderCoverPpm,
    ladderMaxRows: r.ladderMaxRows, compounding: r.compounding,
  }
}

export function parseIbCreate(body: any, defaultCostPpm: number, today: ISODate): NewIbRun {
  if (!nonEmpty(body?.name) || body.name.length > MAX_NAME) throw new IbBadInput('name')
  if (!nonEmpty(body?.ticker) || body.ticker.length > MAX_TICKER) throw new IbBadInput('ticker')
  if (!isInt32(body?.poolCents)) throw new IbBadInput('poolCents')
  const ticker = normTicker(body.ticker)
  const { settings, costPpm } = parseIbSettings(body, defaultIbSettings(ticker, body.poolCents))
  return { ...settings, ticker, name: body.name, costPpm: costPpm ?? defaultCostPpm, startDate: today }
}
