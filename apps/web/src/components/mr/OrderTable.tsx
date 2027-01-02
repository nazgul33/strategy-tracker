import { enumLabelKey, orderKindTone, orderPriceText, orderReasonText, orderStatusTone } from '../../viewmodels';
import { useT } from '../../i18n';
import { Badge, EmptyNote, TableWrap, Td, Th } from '../ui';
import { MrDayHeaderRow } from './DayGroups';
import type { OrderDay, OrderRow } from './orderDays';

type T = ReturnType<typeof useT>;

const COUNTS = [
  ['open', 'mrOrders.nOpen'],
  ['filled', 'mrOrders.nFilled'],
  ['cancelled', 'mrOrders.nCancelled'],
  ['notFilled', 'mrOrders.nNotFilled'],
  ['placedAgain', 'mrOrders.nPlacedAgain'],
] as const;

function summaryText({ rows, counts }: OrderDay, t: T): string {
  const total = rows.length === 1 ? t('mrOrders.countOne') : t('mrOrders.count', { n: rows.length });
  const parts = COUNTS.filter(([key]) => counts[key] > 0).map(([key, label]) => t(label, { n: counts[key] }));
  return [total, ...parts].join(' · ');
}

function noteText({ order, chain }: OrderRow, t: T): string {
  let chainNote = '';
  if (chain?.role === 'last') chainNote = t('mrOrders.sameSince', { date: chain.since, n: chain.days });
  else if (chain && order.status === 'stale') chainNote = t('mrOrders.placedAgainOn', { date: chain.next });
  return [orderReasonText(order, t), chainNote].filter(Boolean).join(' · ') || '—';
}

export function MrOrderTable({
  days,
  isOpen,
  onToggle,
  onCancel,
}: {
  days: readonly OrderDay[];
  isOpen: (date: string) => boolean;
  onToggle: (date: string) => void;
  onCancel?: (orderId: number) => void;
}) {
  const t = useT();
  if (days.length === 0) return <EmptyNote>{t('orderEmpty')}</EmptyNote>;
  return (
    <TableWrap>
      <thead>
        <tr>
          <Th className="text-right">{t('orderColBucket')}</Th>
          <Th>{t('orderColOrder')}</Th>
          <Th className="text-right">{t('orderColQty')}</Th>
          <Th className="text-right">{t('orderColPrice')}</Th>
          <Th>{t('orderColStatus')}</Th>
          <Th>{t('orderColNote')}</Th>
          {onCancel && <Th className="text-right">{t('orderColActions')}</Th>}
        </tr>
      </thead>
      {days.map((day) => (
        <tbody key={day.date}>
          <MrDayHeaderRow
            date={day.date}
            open={isOpen(day.date)}
            onToggle={() => onToggle(day.date)}
            colSpan={onCancel ? 7 : 6}
            summary={summaryText(day, t)}
          />
          {isOpen(day.date) &&
            day.rows.map((row) => {
              const o = row.order;
              const placedAgain = o.status === 'stale' && row.chain?.role === 'earlier';
              return (
                <tr key={o.id} className={placedAgain ? 'text-muted-foreground' : undefined}>
                  <Td className="text-right tabular-nums">{o.bucketIdx + 1}</Td>
                  <Td>
                    <Badge tone={orderKindTone(o.kind)}>{t(enumLabelKey('orderKind', o.kind))}</Badge>
                  </Td>
                  <Td className="text-right tabular-nums">{o.shares}</Td>
                  <Td className="text-right tabular-nums">{orderPriceText(o)}</Td>
                  <Td>
                    <Badge tone={orderStatusTone(o.status)}>{t(enumLabelKey('orderStatus', o.status))}</Badge>
                  </Td>
                  <Td className="text-muted-foreground">
                    {/* on a phone the table scrolls sideways: without a width the note wraps a word to a line */}
                    <span className="block min-w-40">{noteText(row, t)}</span>
                  </Td>
                  {onCancel && (
                    <Td className="text-right">
                      {o.status === 'open' && (
                        <button type="button" className="text-xs text-destructive hover:underline" onClick={() => onCancel(o.id)}>
                          {t('cancel')}
                        </button>
                      )}
                    </Td>
                  )}
                </tr>
              );
            })}
        </tbody>
      ))}
    </TableWrap>
  );
}
