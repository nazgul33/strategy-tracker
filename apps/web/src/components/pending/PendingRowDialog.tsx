// Edit dialog of one fill read from a screenshot and still waiting, as the strategies share it. An empty fee stays empty: the server
// computes it from the cycle's rate when the row is confirmed. A row that is no longer waiting (409) closes the dialog at once and the
// panel words why; any other failure that is not a refusal may have saved the edit, so closing asks the panel to read the list again.
// With `aside` (MR's screenshot) the dialog is wide and the fields sit beside it.
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError } from '../../api';
import { autoFeeUsd } from '../../autofee';
import { errorText, isRefusal, isSplitRefusal, type Translate } from '../../errortext';
import { centsToUsdText, isoDate, priceInputValue } from '../../format';
import { useT } from '../../i18n';
import { limitDecimals } from '../../usd';
import { Button, Field, Input, Modal, Select } from '../ui';

type Side = 'buy' | 'sell';

export interface PendingFillText {
  side: Side;
  shares: string;
  price: string;
  fee: string;
  filledOn: string;
}

export interface PendingRowDialogProps<V> {
  /** `vrPending`, `ibPending` or `mrPending`: the ids are `{prefix}SideSelect`, `{prefix}SharesInput`, `{prefix}PriceInput`, `{prefix}FeeInput` and `{prefix}DateInput`. */
  testIdPrefix: string;
  titleKey: string;
  /** What the title's words take, such as MR's ticker. */
  titleParams?: Record<string, string>;
  feeHintKey: string;
  /** The strategy's error catalog prefix (`vrErr`, `ibErr`). */
  errorPrefix: string;
  /** The fee rate of the cycle, for the automatic fee shown as the placeholder; undefined shows "auto" alone. */
  costPpm: number | undefined;
  row: { side: Side; shares: number; price: string; fee: number | null; filledOn: string };
  /** The client checks: the checked value, or the worded message of the first failed check. */
  check: (t: Translate, text: PendingFillText) => { value: V } | { error: string };
  /** Sends the checked value; what it throws is worded and judged here. */
  save: (value: V) => Promise<void>;
  /** More fields of the strategy, after the date. */
  extra?: ReactNode;
  /** Drawn beside the fields in a wide dialog (above them on a narrow screen): MR's screenshot. */
  aside?: ReactNode;
  /** True: a split hold's 409 is a refusal and stays in the dialog (VR); false: every 409 closes it (IB). */
  keepOpenOnSplit409?: boolean;
  onClose: () => void;
  onSaved: () => void;
  /**
   * The list must be read again: the row is no longer waiting (409, with the worded reason; the dialog closes at once), or
   * the save failed without a refusal and may have gone through (called when the dialog is closed, with no message).
   */
  onStale: (message?: string) => void;
}

export function PendingRowDialog<V>({
  testIdPrefix, titleKey, titleParams, feeHintKey, errorPrefix, costPpm, row, check, save, extra, aside, keepOpenOnSplit409 = false, onClose, onSaved, onStale,
}: PendingRowDialogProps<V>) {
  const t = useT();
  const [side, setSide] = useState<Side>(row.side);
  const [shares, setShares] = useState(String(row.shares));
  const [price, setPrice] = useState(priceInputValue(row.price));
  const [fee, setFee] = useState(row.fee === null ? '' : centsToUsdText(row.fee));
  const [filledOn, setFilledOn] = useState(isoDate(row.filledOn));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  // `busy` is the state of the render a handler was made in; this also stops a second submit made before the next render.
  const saving = useRef(false);

  const close = () => {
    if (stale) onStale();
    onClose();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving.current) return;
    setError(null);
    const checked = check(t, { side, shares, price, fee, filledOn });
    if ('error' in checked) {
      setError(checked.error);
      return;
    }
    saving.current = true;
    setBusy(true);
    try {
      await save(checked.value);
      onSaved();
      onClose();
    } catch (err) {
      const message = errorText(err, t, errorPrefix);
      if (err instanceof ApiError && err.status === 409 && !(keepOpenOnSplit409 && isSplitRefusal(err))) {
        onStale(message);
        onClose();
        return;
      }
      // Anything but a refusal may have saved the edit or lost the row: closing re-reads the list.
      if (!isRefusal(err)) setStale(true);
      setError(message);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const auto = autoFeeUsd(shares, price, costPpm);

  const form = (
    <form onSubmit={(e) => void submit(e)} className="space-y-3">
      <Field label={t('manualSide')}>
        <Select data-testid={`${testIdPrefix}SideSelect`} data-autofocus value={side} onChange={(e) => setSide(e.target.value as Side)}>
          <option value="buy">{t('orderSideBuy')}</option>
          <option value="sell">{t('orderSideSell')}</option>
        </Select>
      </Field>
      <Field label={t('manualQty')}>
        <Input data-testid={`${testIdPrefix}SharesInput`} value={shares} onChange={(e) => setShares(e.target.value)} inputMode="numeric" required />
      </Field>
      <Field label={t('manualPrice')} hint={t('manualPriceHint')}>
        <Input
          data-testid={`${testIdPrefix}PriceInput`}
          value={price}
          onChange={(e) => setPrice(limitDecimals(e.target.value, price))}
          inputMode="decimal"
          placeholder="349.99"
          required
        />
      </Field>
      <Field label={`${t('manualFee')} (${t('optional')})`} hint={t(feeHintKey)}>
        <Input
          data-testid={`${testIdPrefix}FeeInput`}
          value={fee}
          onChange={(e) => setFee(limitDecimals(e.target.value, fee))}
          inputMode="decimal"
          placeholder={auto === '' ? t('pendingFeeAuto') : t('pendingFeeAutoPlaceholder', { fee: auto })}
        />
      </Field>
      <Field label={t('manualFilledOn')}>
        <Input type="date" data-testid={`${testIdPrefix}DateInput`} value={filledOn} onChange={(e) => setFilledOn(e.target.value)} required />
      </Field>
      {extra}
      {error !== null && (
        <p role="alert" data-testid="error" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <Button onClick={close}>{t('cancel')}</Button>
        <Button type="submit" variant="primary" busy={busy}>
          {t('dialog.save')}
        </Button>
      </div>
    </form>
  );

  return (
    <Modal wide={aside !== undefined} title={t(titleKey, titleParams)} onClose={close} closeOnEscape={false}>
      {aside === undefined ? form : (
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_16rem]">
          {aside}
          {form}
        </div>
      )}
    </Modal>
  );
}
