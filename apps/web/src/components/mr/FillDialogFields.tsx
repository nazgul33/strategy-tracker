import { useT } from '../../i18n';
import { limitDecimals } from '../../usd';
import { Field, Input } from '../ui';

// The amount and date fields of the fill dialog; the dialog owns the values and the auto-fee rule.
export function MrFillDialogFields({
  shares,
  price,
  fee,
  filledOn,
  onShares,
  onPrice,
  onFee,
  onFilledOn,
}: {
  shares: string;
  price: string;
  fee: string;
  filledOn: string;
  onShares: (value: string) => void;
  onPrice: (value: string) => void;
  onFee: (value: string) => void;
  onFilledOn: (value: string) => void;
}) {
  const t = useT();
  return (
    <>
      <Field label={t('manualQty')}>
        <Input
          data-testid="manualSharesInput"
          value={shares}
          onChange={(e) => onShares(e.target.value)}
          inputMode="numeric"
          required
        />
      </Field>
      <Field label={t('manualPrice')} hint={t('manualPriceHint')}>
        <Input
          data-testid="manualPriceInput"
          value={price}
          onChange={(e) => onPrice(limitDecimals(e.target.value, price))}
          inputMode="decimal"
          placeholder="349.99"
          required
        />
      </Field>
      <Field label={`${t('manualFee')} (${t('optional')})`}>
        <Input
          data-testid="manualFeeInput"
          value={fee}
          onChange={(e) => onFee(limitDecimals(e.target.value, fee))}
          inputMode="decimal"
          placeholder="1.50"
        />
      </Field>
      <Field label={t('manualFilledOn')}>
        <Input
          type="date"
          data-testid="manualDateInput"
          value={filledOn}
          onChange={(e) => onFilledOn(e.target.value)}
          required
        />
      </Field>
    </>
  );
}
