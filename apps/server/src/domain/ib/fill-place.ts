import type { IbDayPlace } from '@st/strategies/infinite-buying'

/**
 * Where in its day a booked fill happened. `judged`: the place the assumption gave the order the fill answers, when that order was assumed
 * filled; it wins when given. Otherwise a take-profit fill of a normal (limit) take-profit is `before-close`, or `after-close` when the
 * owner says it happened after the close; every other fill, and every take-profit fill of a LOC take-profit, is at the close.
 */
export function placeOfFill(i: { orderKind: string | null; takeProfitType: 'normal' | 'loc'; afterClose: boolean; judged?: IbDayPlace | null }): IbDayPlace {
  if (i.judged !== undefined && i.judged !== null) return i.judged
  if (i.orderKind !== 'take-profit' || i.takeProfitType !== 'normal') return 'close'
  return i.afterClose ? 'after-close' : 'before-close'
}
