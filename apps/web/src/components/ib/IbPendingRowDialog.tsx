// Edit dialog of one fill read from a screenshot and still waiting: the shared dialog (`PendingRowDialog`) with IB's "Which order" select.
// An empty fee stays empty: the server computes it from the cycle's rate when the row is confirmed.
import { useState } from 'react';
import { ibApi } from '../../api.ib';
import type { IbOrderKind } from '../../api.ib.types';
import { useT } from '../../i18n';
import { PendingRowDialog } from '../pending/PendingRowDialog';
import { Field, Select } from '../ui';
import { IB_ORDER_KINDS } from './ibEntryText';
import { ibFillChecks } from './ibFillChecks';
import type { IbReviewRow } from './ibReviewAdapter';
import { rowKindText } from './ibText';

export interface IbPendingRowDialogProps {
  runId: number;
  /** The fee rate of the cycle, for the automatic fee shown as the placeholder. */
  costPpm: number;
  row: Pick<IbReviewRow, 'id' | 'side' | 'shares' | 'price' | 'fee' | 'filledOn' | 'orderKind' | 'order'>;
  onClose: () => void;
  onSaved: () => void;
  /**
   * The view must be read again: the row is no longer waiting (409, with the worded reason; the dialog closes at once), or
   * the save failed without a refusal and may have gone through (called when the dialog is closed, with no message).
   */
  onStale: (message?: string) => void;
}

export function IbPendingRowDialog({ runId, costPpm, row, onClose, onSaved, onStale }: IbPendingRowDialogProps) {
  const t = useT();
  // '' is no saved kind: the row books the matched order's kind, if it has one.
  const [orderKind, setOrderKind] = useState<IbOrderKind | ''>(row.orderKind ?? '');

  return (
    <PendingRowDialog
      testIdPrefix="ibPending"
      titleKey="ib.pendingRows.editTitle"
      feeHintKey="ib.pendingRows.feeHint"
      errorPrefix="ibErr"
      costPpm={costPpm}
      row={row}
      check={ibFillChecks}
      save={(value) => ibApi.updatePending(runId, row.id, { ...value, orderKind: orderKind === '' ? null : orderKind })}
      onClose={onClose}
      onSaved={onSaved}
      onStale={onStale}
      extra={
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
      }
    />
  );
}
