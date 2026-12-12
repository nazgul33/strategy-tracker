// Edit dialog of one fill read from a screenshot and still waiting: the shared dialog (`PendingRowDialog`) with VR's wording. An empty
// fee stays empty: the server computes it from the run's cost when the row is confirmed.
import { vrApi } from '../../api.vr';
import type { VrPendingDto } from '../../api.vr.types';
import { PendingRowDialog } from '../pending/PendingRowDialog';
import { vrFillChecks } from './vrFillChecks';

export interface VrPendingDialogProps {
  runId: number;
  costPpm: number;
  row: VrPendingDto;
  onClose: () => void;
  onSaved: () => void;
  /**
   * The list must be read again: the row is no longer waiting (409, with the worded reason; the dialog closes at once), or
   * the save failed without a refusal and may have gone through (called when the dialog is closed, with no message).
   */
  onStale: (message?: string) => void;
}

export function VrPendingDialog({ runId, costPpm, row, onClose, onSaved, onStale }: VrPendingDialogProps) {
  return (
    <PendingRowDialog
      testIdPrefix="vrPending"
      titleKey="vr.pendingEditTitle"
      feeHintKey="vr.pendingFeeHint"
      errorPrefix="vrErr"
      costPpm={costPpm}
      row={row}
      check={vrFillChecks}
      save={(value) => vrApi.updatePending(runId, row.id, value)}
      keepOpenOnSplit409
      onClose={onClose}
      onSaved={onSaved}
      onStale={onStale}
    />
  );
}
