// The optional opening positions of the "New run" dialog: the cash and one row per position.
import { useT } from '../../i18n';
import { limitDecimals } from '../../usd';
import { Button, Field, Input } from '../ui';

export interface SeedRow {
  shares: string;
  buyPrice: string;
  filledOn: string;
}

const EMPTY_ROW: SeedRow = { shares: '', buyPrice: '', filledOn: '' };

export function MrCreateRunSeedFields({
  cash,
  onCash,
  rows,
  onRows,
}: {
  cash: string;
  onCash: (v: string) => void;
  rows: SeedRow[];
  onRows: (next: SeedRow[]) => void;
}) {
  const t = useT();
  const setRow = (i: number, patch: Partial<SeedRow>) => onRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <details>
      <summary className="cursor-pointer text-xs text-muted-foreground">
        {t('seedTitle')} · {t('optional')}
      </summary>
      <div className="mt-3 space-y-3">
        <Field label={t('seedCash')}>
          <Input value={cash} onChange={(e) => onCash(limitDecimals(e.target.value, cash))} inputMode="decimal" className="w-40" />
        </Field>
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input
              aria-label={t('seedShares')}
              className="w-20"
              inputMode="numeric"
              placeholder={t('seedShares')}
              value={r.shares}
              onChange={(e) => setRow(i, { shares: e.target.value })}
            />
            <Input
              aria-label={t('seedBuyPrice')}
              className="w-28"
              inputMode="decimal"
              placeholder={t('seedBuyPrice')}
              value={r.buyPrice}
              onChange={(e) => setRow(i, { buyPrice: limitDecimals(e.target.value, r.buyPrice) })}
            />
            <Input
              aria-label={t('seedFilledOn')}
              className="w-36"
              type="date"
              value={r.filledOn}
              onChange={(e) => setRow(i, { filledOn: e.target.value })}
            />
            <Button aria-label={t('seedRemoveRow')} variant="danger" onClick={() => onRows(rows.filter((_, j) => j !== i))}>
              ✕
            </Button>
          </div>
        ))}
        <Button onClick={() => onRows([...rows, EMPTY_ROW])}>{t('seedAddRow')}</Button>
      </div>
    </details>
  );
}
