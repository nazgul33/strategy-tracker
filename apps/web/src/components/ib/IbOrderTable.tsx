// The order table of one day: side, order type, shares, price, which row it is and its worded remarks. Shared by the
// run page's orders and the daily log; the cells that word an order are shared with the Pending tab.
import { Fragment } from 'react';

import type { IbOrderDto } from '../../api.ib.types';
import { priceUsd } from '../../format';
import { useT } from '../../i18n';
import { TableWrap, Td, Th } from '../ui';
import { orderTypeText, remarkText, rowKindText } from './ibText';

const NUM = 'text-right tabular-nums';

/** The column heads of `IbOrderCells`. */
export function IbOrderHeads() {
  const t = useT();
  return (
    <>
      <Th>{t('orderColSide')}</Th>
      <Th>{t('ib.colType')}</Th>
      <Th className="text-right">{t('ib.colQty')}</Th>
      <Th className="text-right">{t('fillColPrice')}</Th>
      <Th>{t('ib.colKind')}</Th>
    </>
  );
}

/** The cells that word an order: side, order type, shares, price and which row it is. */
export function IbOrderCells({ order }: { order: IbOrderDto }) {
  const t = useT();
  return (
    <>
      <Td>{t(order.side === 'buy' ? 'orderSideBuy' : 'orderSideSell')}</Td>
      <Td>{orderTypeText(t, order.type)}</Td>
      <Td className={NUM}>{order.shares}</Td>
      <Td className={NUM}>{order.price === null ? t('ib.priceMoc') : priceUsd(order.price)}</Td>
      <Td>{rowKindText(t, order.kind)}</Td>
    </>
  );
}

function OrderRow({ order }: { order: IbOrderDto }) {
  const t = useT();
  return (
    <tr data-testid="ibOrderRow">
      <IbOrderCells order={order} />
      <Td>{order.remarks.map((r) => remarkText(t, r)).join('; ')}</Td>
    </tr>
  );
}

/** A line that stands under the row of `orders[index]`, across the whole table. */
export interface IbOrderNote {
  index: number;
  text: string;
  testId: string;
}

export function IbOrderTable({ orders, testId, note }: { orders: IbOrderDto[]; testId?: string; note?: IbOrderNote }) {
  const t = useT();
  const table = (
    <TableWrap>
      <thead>
        <tr>
          <IbOrderHeads />
          <Th>{t('ib.colRemarks')}</Th>
        </tr>
      </thead>
      <tbody>
        {orders.map((order, i) => (
          <Fragment key={i}>
            <OrderRow order={order} />
            {note?.index === i && (
              <tr data-testid={note.testId}>
                <Td colSpan={6} className="text-muted-foreground">
                  {note.text}
                </Td>
              </tr>
            )}
          </Fragment>
        ))}
      </tbody>
    </TableWrap>
  );
  return testId === undefined ? table : <div data-testid={testId}>{table}</div>;
}
