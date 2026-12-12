// What Confirm all did: how many rows were booked and the rows left waiting (a line only when its count is above 0).
import type { VrConfirmAllResult } from '../../api.vr.types';
import { useT } from '../../i18n';
import { ConfirmAllSummary } from '../pending/ConfirmAllSummary';

export function VrConfirmAllSummary({ result }: { result: VrConfirmAllResult }) {
  const t = useT();

  return (
    <ConfirmAllSummary testIdPrefix="vrConfirmAll" booked={t('vr.confirmAllBooked', { n: result.confirmed })} refusedHead="" refused={[]}>
      {result.skippedUndated > 0 && <p data-testid="vrConfirmAllLeftUndated">{t('vr.confirmAllLeftUndated', { n: result.skippedUndated })}</p>}
    </ConfirmAllSummary>
  );
}
