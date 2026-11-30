import type { IbOrder } from '@st/strategies/infinite-buying'

/** An order as the log row and the HTTP answers carry it: the price as the decimal string of bigint myriadths. */
export interface IbOrderDto { side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; price: string | null; shares: number; remarks: string[] }

export const orderDto = (o: IbOrder): IbOrderDto =>
  ({ side: o.side, type: o.type, kind: o.kind, price: o.price === null ? null : o.price.toString(), shares: o.shares, remarks: [...o.remarks] })

/**
 * Whether two order lists in wire form are the same: the same orders in the same order, field by field as they are written.
 * A side may be the parsed `ordersJson` of a stored row, whatever it holds.
 */
export const sameOrders = (a: readonly IbOrderDto[], b: readonly IbOrderDto[]): boolean => JSON.stringify(a) === JSON.stringify(b)
