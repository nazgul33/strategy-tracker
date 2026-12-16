// Edit dialog of one fill read from a screenshot and still waiting: the shared dialog (`PendingRowDialog`) with VR's wording. An empty
// fee stays empty: the server computes it from the run's cost when the row is confirmed. The order price is sent only when the owner
// changed it (absent keeps the stored one; an empty field or 0 clears it).
import { useState } from 'react';
import { vrApi } from '../../api.vr';
import type { VrPendingDto } from '../../api.vr.types';
import { priceInputValue } from '../../format';
import { useT } from '../../i18n';
import { limitDecimals } from '../../usd';
import { PendingRowDialog, type PendingFillText } from '../pending/PendingRowDialog';
import { Field, Input } from '../ui';
import { vrFillChecks } from './vrFillChecks';

export interface VrPendingDialogProps {
  runId: number;
  costPpm: number;
  /** The row's stored figures; `dateRead` false shows that saving confirms the date. */
  row: Pick<VrPendingDto, 'id' | 'side' | 'shares' | 'price' | 'fee' | 'filledOn' | 'orderPrice' | 'dateRead'>;
  onClose: () => void;
  onSaved: () => void;
  /**
   * The list must be read again: the row is no longer waiting (409, with the worded reason; the dialog closes at once), or
   * the save failed without a refusal and may have gone through (called when the dialog is closed, with no message).
   */
  onStale: (message?: string) => void;
}

export function VrPendingDialog({ runId, costPpm, row, onClose, onSaved, onStale }: VrPendingDialogProps) {
  const t = useT();
  const storedOrderPrice = priceInputValue(row.orderPrice);
  const [orderPrice, setOrderPrice] = useState(storedOrderPrice);
  const changed = orderPrice.trim() !== storedOrderPrice;

  return (
    <PendingRowDialog
      testIdPrefix="vrPending"
      titleKey="vr.pendingEditTitle"
      feeHintKey="vr.pendingFeeHint"
      errorPrefix="vrErr"
      costPpm={costPpm}
      row={row}
      check={(tr, text: PendingFillText) => vrFillChecks(tr, { ...text, orderPrice })}
      save={(value) => vrApi.updatePending(runId, row.id, { ...value, orderPrice: changed ? value.orderPrice : undefined })}
      extra={
        <>
          {!row.dateRead && (
            <p data-testid="vrPendingDateConfirmHint" className="text-xs text-warning">
              {t('vr.pendingDateConfirmHint')}
            </p>
          )}
          <Field label={`${t('vr.colOrderPrice')} (${t('optional')})`}>
            <Input
              data-testid="vrPendingOrderPriceInput"
              value={orderPrice}
              onChange={(e) => setOrderPrice(limitDecimals(e.target.value, orderPrice))}
              inputMode="decimal"
              placeholder="349.99"
            />
          </Field>
        </>
      }
      keepOpenOnSplit409
      onClose={onClose}
      onSaved={onSaved}
      onStale={onStale}
    />
  );
}
