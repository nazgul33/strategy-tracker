// The form of the day's other fills inside the cycle-end warning: rows of side, shares, price, fee and which order, booked with the sale.
import type { IbTakeProfitType } from '../../api.ib.types';
import { useT } from '../../i18n';
import { limitDecimals } from '../../usd';
import { Button, Input, Select } from '../ui';
import { alsoHasBox, blankAlsoRow, type IbAlsoRow } from './ibAlsoFills';
import { IB_ORDER_KINDS } from './ibEntryText';
import { rowKindText } from './ibText';

export function IbCycleEndFills({
  rows,
  takeProfitType,
  day,
  seq,
  error,
  onChange,
}: {
  rows: IbAlsoRow[];
  takeProfitType: IbTakeProfitType;
  day: string;
  seq: number;
  error: string | null;
  onChange: (rows: IbAlsoRow[]) => void;
}) {
  const t = useT();
  const set = (n: number, patch: Partial<IbAlsoRow>) => onChange(rows.map((r, i) => (i === n ? { ...r, ...patch } : r)));
  if (rows.length === 0) {
    return (
      <Button data-testid="ibCycleEndAddFills" onClick={() => onChange([blankAlsoRow()])}>
        {t('ib.cycleEnd.addFills')}
      </Button>
    );
  }
  return (
    <div className="space-y-2">
      <p data-testid="ibCycleEndAlsoHint" className="text-sm">
        {t('ib.cycleEnd.alsoHint', { date: day, seq })}
      </p>
      {rows.map((row, n) => (
        <div key={row.key} className="flex flex-wrap items-center gap-2 rounded border border-border p-2 text-sm">
          <Select aria-label={t('manualSide')} data-testid={`ibCycleEndAlsoSide-${n}`} value={row.side} onChange={(e) => set(n, { side: e.target.value as IbAlsoRow['side'] })}>
            <option value="buy">{t('orderSideBuy')}</option>
            <option value="sell">{t('orderSideSell')}</option>
          </Select>
          <Input
            aria-label={t('manualQty')}
            placeholder={t('manualQty')}
            data-testid={`ibCycleEndAlsoShares-${n}`}
            value={row.shares}
            onChange={(e) => set(n, { shares: e.target.value })}
            inputMode="numeric"
            className="w-20"
          />
          <Input
            aria-label={t('manualPrice')}
            placeholder={t('manualPrice')}
            data-testid={`ibCycleEndAlsoPrice-${n}`}
            value={row.price}
            onChange={(e) => set(n, { price: limitDecimals(e.target.value, row.price) })}
            inputMode="decimal"
            className="w-24"
          />
          <Input
            aria-label={`${t('manualFee')} (${t('optional')})`}
            placeholder={`${t('manualFee')} (${t('optional')})`}
            data-testid={`ibCycleEndAlsoFee-${n}`}
            value={row.fee}
            onChange={(e) => set(n, { fee: limitDecimals(e.target.value, row.fee) })}
            inputMode="decimal"
            className="w-28"
          />
          <Select
            aria-label={`${t('ib.fill.kind')} (${t('optional')})`}
            data-testid={`ibCycleEndAlsoKind-${n}`}
            value={row.orderKind}
            onChange={(e) => set(n, { orderKind: e.target.value })}
          >
            <option value="">{t('ib.fill.kindNone')}</option>
            {IB_ORDER_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {rowKindText(t, kind)}
              </option>
            ))}
          </Select>
          {alsoHasBox(row, takeProfitType) && (
            <label className="flex items-center gap-1">
              <input type="checkbox" data-testid={`ibCycleEndAlsoAfterClose-${n}`} checked={row.afterClose} onChange={(e) => set(n, { afterClose: e.target.checked })} />
              {t('ib.fill.afterClose')}
            </label>
          )}
          <Button data-testid={`ibCycleEndAlsoRemove-${n}`} onClick={() => onChange(rows.filter((_, i) => i !== n))}>
            {t('ib.cycleEnd.alsoRemove')}
          </Button>
        </div>
      ))}
      <Button data-testid="ibCycleEndAddAnother" onClick={() => onChange([...rows, blankAlsoRow()])}>
        {t('ib.cycleEnd.alsoAnother')}
      </Button>
      {error !== null && (
        <p data-testid="ibCycleEndAlsoError" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
