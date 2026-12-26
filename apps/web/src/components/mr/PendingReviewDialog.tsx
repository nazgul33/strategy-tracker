// Edit dialog of one mean-reversion fill read from a screenshot and still waiting (spec D-MR4, decision 13): the shared dialog
// (`PendingRowDialog`) with the row's screenshot beside the fields, so a figure can be read against the image. Save stores the edit; nothing
// is booked here. An empty fee is saved as none: the automatic fee is booked.
import { api } from '../../api';
import type { PendingEditInput } from '../../api.mr.pending.types';
import type { Translate } from '../../errortext';
import { ungroupUsd, usdFeeOrNull, usdOrNull } from '../../usd';
import { ScreenshotLink } from '../ScreenshotLink';
import { PendingRowDialog, type PendingFillText } from '../pending/PendingRowDialog';
import type { MrReviewRow } from './reviewAdapter';

const MAX_SHARES = 2_147_483_647;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The client checks of the edit; they mirror the server's (`PUT /api/mr/pending/:id`), so a refusal there is rare. */
export function pendingEditChecks(t: Translate, f: PendingFillText): { value: PendingEditInput } | { error: string } {
  const shares = Number(f.shares.trim());
  if (!/^\d+$/.test(f.shares.trim()) || shares <= 0) return { error: t('manualInvalidQty') };
  if (shares > MAX_SHARES) return { error: t('fillErr.invalid-shares') };
  const price = usdOrNull(ungroupUsd(f.price));
  if (price === null) return { error: t('manualInvalidPrice') };
  const fee = f.fee.trim() === '' ? null : usdFeeOrNull(ungroupUsd(f.fee));
  if (f.fee.trim() !== '' && fee === null) return { error: t('manualInvalidFee') };
  if (!ISO_DATE.test(f.filledOn)) return { error: t('manualInvalidDate') };
  return { value: { side: f.side, shares, price, fee, filledOn: f.filledOn } };
}

export interface PendingReviewDialogProps {
  row: MrReviewRow;
  /** The run's ticker, in the title. */
  ticker: string;
  /** The run's cost, for the automatic fee shown as the fee's placeholder; undefined shows "auto" alone. */
  costPpm: number | undefined;
  onClose: () => void;
  onSaved: () => void;
  /**
   * The view must be read again: the row is no longer waiting or its run is closed (409, with the worded reason; the dialog closes at
   * once), or the save failed without a refusal and may have gone through (called when the dialog is closed, with no message).
   */
  onStale: (message?: string) => void;
}

export function MrPendingReviewDialog({ row, ticker, costPpm, onClose, onSaved, onStale }: PendingReviewDialogProps) {
  return (
    <PendingRowDialog
      testIdPrefix="mrPending"
      titleKey="pendingView.mr.editTitle"
      titleParams={{ ticker }}
      feeHintKey="pendingView.mr.feeHint"
      errorPrefix="pendingView.mr.editErr"
      costPpm={costPpm}
      row={row}
      check={pendingEditChecks}
      save={(value) => api.updatePending(row.id, value)}
      aside={
        row.captureId !== null && row.hasImage ? (
          // On a phone the picture sits above the fields: it keeps to less than half the screen and scrolls inside its frame.
          <div data-testid="mrPendingShot" className="max-h-[40vh] overflow-auto rounded border border-border bg-background md:max-h-[70vh]">
            <ScreenshotLink captureId={row.captureId} imgClassName="w-full" />
          </div>
        ) : undefined
      }
      onClose={onClose}
      onSaved={onSaved}
      onStale={onStale}
    />
  );
}
