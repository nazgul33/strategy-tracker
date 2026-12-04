// Edit dialog of one fill read from a screenshot and still waiting. An empty fee stays empty: the server computes it from the
// cycle's rate when the row is confirmed. A row that is no longer waiting closes the dialog and asks for a re-read.
import { useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../api';
import { ibApi } from '../../api.ib';
import type { IbPendingDto, IbPendingInput } from '../../api.ib.pending.types';
import type { IbOrderKind, IbSide } from '../../api.ib.types';
import { autoFeeUsd } from '../../autofee';
import { errorText, isRefusal } from '../../errortext';
import { centsToUsdText, isoDate, priceInputValue } from '../../format';
import { useT } from '../../i18n';
import { Button, Field, Input, Modal, Select } from '../ui';
import { IB_ORDER_KINDS } from './ibEntryText';
import { ibFillChecks } from './ibFillChecks';
import { rowKindText } from './ibText';

export interface IbPendingRowDialogProps {
  runId: number;
  /** The fee rate of the cycle, for the automatic fee shown as the placeholder. */
  costPpm: number;
  row: IbPendingDto;
  onClose: () => void;
  onSaved: () => void;
  /**
   * The list must be read again: the row is no longer waiting (409, with the worded reason; the dialog closes at once), or
   * the save failed without a refusal and may have gone through (called when the dialog is closed, with no message).
   */
  onStale: (message?: string) => void;
}

export function IbPendingRowDialog({ runId, costPpm, row, onClose, onSaved, onStale }: IbPendingRowDialogProps) {
  const t = useT();
  const [side, setSide] = useState<IbSide>(row.side);
  const [shares, setShares] = useState(String(row.shares));
  const [price, setPrice] = useState(priceInputValue(row.price));
  const [fee, setFee] = useState(row.fee === null ? '' : centsToUsdText(row.fee));
  const [filledOn, setFilledOn] = useState(isoDate(row.filledOn));
  // '' is no saved kind: the row books the matched order's kind, if it has one.
  const [orderKind, setOrderKind] = useState<IbOrderKind | ''>(row.orderKind ?? '');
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
    const checked = ibFillChecks(t, { side, shares, price, fee, filledOn });
    if ('error' in checked) {
      setError(checked.error);
      return;
    }
    const body: IbPendingInput = { ...checked.value, orderKind: orderKind === '' ? null : orderKind };
    saving.current = true;
    setBusy(true);
    try {
      await ibApi.updatePending(runId, row.id, body);
      onSaved();
      onClose();
    } catch (err) {
      const message = errorText(err, t, 'ibErr');
      if (err instanceof ApiError && err.status === 409) {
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

  return (
    <Modal title={t('ib.pendingRows.editTitle')} onClose={close} closeOnEscape={false}>
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <Field label={t('manualSide')}>
          <Select data-testid="ibPendingSideSelect" data-autofocus value={side} onChange={(e) => setSide(e.target.value as IbSide)}>
            <option value="buy">{t('orderSideBuy')}</option>
            <option value="sell">{t('orderSideSell')}</option>
          </Select>
        </Field>
        <Field label={t('manualQty')}>
          <Input data-testid="ibPendingSharesInput" value={shares} onChange={(e) => setShares(e.target.value)} inputMode="numeric" required />
        </Field>
        <Field label={t('manualPrice')} hint={t('manualPriceHint')}>
          <Input
            data-testid="ibPendingPriceInput"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            inputMode="decimal"
            placeholder="349.99"
            required
          />
        </Field>
        <Field label={`${t('manualFee')} (${t('optional')})`} hint={t('ib.pendingRows.feeHint')}>
          <Input
            data-testid="ibPendingFeeInput"
            value={fee}
            onChange={(e) => setFee(e.target.value)}
            inputMode="decimal"
            placeholder={auto === '' ? t('pendingFeeAuto') : t('pendingFeeAutoPlaceholder', { fee: auto })}
          />
        </Field>
        <Field label={t('manualFilledOn')}>
          <Input type="date" data-testid="ibPendingDateInput" value={filledOn} onChange={(e) => setFilledOn(e.target.value)} required />
        </Field>
        <Field label={`${t('ib.fill.kind')} (${t('optional')})`}>
          <Select data-testid="ibPendingKindSelect" value={orderKind} onChange={(e) => setOrderKind(e.target.value as IbOrderKind | '')}>
            <option value="">
              {row.order === null ? t('ib.fill.kindNone') : t('ib.pendingRows.kindFromOrder', { kind: rowKindText(t, row.order.kind) })}
            </option>
            {IB_ORDER_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {rowKindText(t, kind)}
              </option>
            ))}
          </Select>
        </Field>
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
    </Modal>
  );
}
