// The orders sent on a day of "Edit and book", each with its mark (what the stored prices say of it) and, except for one the owner booked, a tick for "It filled".
import type { IbAssumedRowDto } from '../../api.ib.types';
import { useT } from '../../i18n';
import { TableWrap, Td, Th } from '../ui';
import { assumedMarkText } from './ibAssumedText';
import { IbOrderCells, IbOrderHeads } from './IbOrderTable';

export interface IbAssumedOrdersProps {
  rows: readonly IbAssumedRowDto[];
  /** The day's stored high, and whether its close is not stored yet: what an uncertain order's mark depends on. */
  high: string | null;
  closePending: boolean;
  ticked: (index: number) => boolean;
  onTick: (index: number, on: boolean) => void;
}

export function IbAssumedOrders({ rows, high, closePending, ticked, onTick }: IbAssumedOrdersProps) {
  const t = useT();
  return (
    <div className="space-y-1">
      <h3 data-testid="ibAssumedOrdersHead" className="text-sm font-semibold">
        {t('ib.assumed.ordersHead')}
      </h3>
      <TableWrap>
        <thead>
          <tr>
            <IbOrderHeads />
            <Th>{t('orderColStatus')}</Th>
            <Th>
              <span className="sr-only">{t('ib.assumed.tick')}</span>
            </Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} data-testid={`ibAssumedOrder-${i}`}>
              <IbOrderCells order={row} />
              <Td>
                <span data-testid={`ibAssumedMark-${i}`}>{assumedMarkText(t, row, { high, closePending })}</span>
              </Td>
              <Td>
                {row.outcome !== 'booked' && (
                  <label className="inline-flex items-center gap-2">
                    <input type="checkbox" data-testid={`ibAssumedTick-${i}`} checked={ticked(i)} onChange={(e) => onTick(i, e.target.checked)} />
                    {t('ib.assumed.tick')}
                  </label>
                )}
              </Td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
    </div>
  );
}
