// The order table of one day: side, order type, shares, price, which row it is and its worded remarks. Shared by the
// run page's orders and the daily log.
import type { IbOrderDto } from '../../api.ib.types';
import { priceUsd } from '../../format';
import { useT } from '../../i18n';
import { TableWrap, Td, Th } from '../ui';
import { orderTypeText, remarkText, rowKindText } from './ibText';

const NUM = 'text-right tabular-nums';

function OrderRow({ order }: { order: IbOrderDto }) {
  const t = useT();
  return (
    <tr data-testid="ibOrderRow">
      <Td>{t(order.side === 'buy' ? 'orderSideBuy' : 'orderSideSell')}</Td>
      <Td>{orderTypeText(t, order.type)}</Td>
      <Td className={NUM}>{order.shares}</Td>
      <Td className={NUM}>{order.price === null ? t('ib.priceMoc') : priceUsd(order.price)}</Td>
      <Td>{rowKindText(t, order.kind)}</Td>
      <Td>{order.remarks.map((r) => remarkText(t, r)).join('; ')}</Td>
    </tr>
  );
}

export function IbOrderTable({ orders, testId }: { orders: IbOrderDto[]; testId?: string }) {
  const t = useT();
  const table = (
    <TableWrap>
      <thead>
        <tr>
          <Th>{t('orderColSide')}</Th>
          <Th>{t('ib.colType')}</Th>
          <Th className="text-right">{t('ib.colShares')}</Th>
          <Th className="text-right">{t('fillColPrice')}</Th>
          <Th>{t('ib.colKind')}</Th>
          <Th>{t('ib.colRemarks')}</Th>
        </tr>
      </thead>
      <tbody>
        {orders.map((order, i) => (
          <OrderRow key={i} order={order} />
        ))}
      </tbody>
    </TableWrap>
  );
  return testId === undefined ? table : <div data-testid={testId}>{table}</div>;
}
