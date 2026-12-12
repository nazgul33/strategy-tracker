// What Confirm all did: how many rows were booked, each refused row with its reason, and the rows left waiting (a line only when its count is above 0).
import { ApiError, type ApiErrorCode } from '../../api';
import type { VrConfirmAllResult, VrPendingDto } from '../../api.vr.types';
import { errorText } from '../../errortext';
import { useT } from '../../i18n';
import { ConfirmAllSummary } from '../pending/ConfirmAllSummary';
import { pendingFillText } from '../pending/pendingText';

/** `rows` is the list as it was before Confirm all: the server names a refused row by id only. */
export function VrConfirmAllSummary({ result, rows }: { result: VrConfirmAllResult; rows: VrPendingDto[] }) {
  const t = useT();

  const codeText = (code: string): string =>
    errorText(new ApiError(code === 'vr-not-pending' ? 409 : 422, code as ApiErrorCode), t, 'vrErr');

  const fillText = (id: number): string => {
    const row = rows.find((r) => r.id === id);
    return row ? pendingFillText(t, row, 'vr.pendingFillLine') : `#${id}`;
  };

  return (
    <ConfirmAllSummary
      testIdPrefix="vrConfirmAll"
      booked={t('vr.confirmAllBooked', { n: result.confirmed })}
      refusedHead={t('vr.confirmAllRefusedHead', { n: result.refused.length })}
      refused={result.refused.map((r) => ({ id: r.id, text: t('vr.confirmAllRefusedRow', { fill: fillText(r.id), reason: codeText(r.error) }) }))}
    >
      {result.skippedDuplicates > 0 && (
        <p data-testid="vrConfirmAllLeftDuplicates">{t('vr.confirmAllLeftDuplicates', { n: result.skippedDuplicates })}</p>
      )}
      {result.skippedUndated > 0 && <p data-testid="vrConfirmAllLeftUndated">{t('vr.confirmAllLeftUndated', { n: result.skippedUndated })}</p>}
    </ConfirmAllSummary>
  );
}
