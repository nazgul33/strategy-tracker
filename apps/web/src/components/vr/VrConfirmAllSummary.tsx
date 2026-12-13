// What Confirm all did: how many rows were booked, how many booked fills they replaced and the rows left waiting (a line only when its count is above 0).
import type { VrConfirmAllResult } from '../../api.vr.types';
import { useT } from '../../i18n';
import { ConfirmAllSummary } from '../pending/ConfirmAllSummary';

export function VrConfirmAllSummary({ result }: { result: VrConfirmAllResult }) {
  const t = useT();

  return (
    <ConfirmAllSummary testIdPrefix="vrConfirmAll" booked={t('vr.confirmAllBooked', { n: result.confirmed })}>
      {result.replaced > 0 && <p data-testid="vrConfirmAllReplaced">{t('vr.confirmAllReplaced', { n: result.replaced })}</p>}
      {result.skippedUndated > 0 && <p data-testid="vrConfirmAllLeftUndated">{t('vr.confirmAllLeftUndated', { n: result.skippedUndated })}</p>}
      {result.skippedOutsideCycle > 0 && <p data-testid="vrConfirmAllOutsideCycle">{t('vr.confirmAllOutsideCycle', { n: result.skippedOutsideCycle })}</p>}
      {result.skippedSuperseded > 0 && <p data-testid="vrConfirmAllSuperseded">{t('vr.confirmAllSuperseded', { n: result.skippedSuperseded })}</p>}
      {result.skippedMarked > 0 && <p data-testid="vrConfirmAllMarked">{t('vr.confirmAllMarked', { n: result.skippedMarked })}</p>}
      {result.skippedFuture > 0 && <p data-testid="vrConfirmAllFuture">{t('vr.confirmAllFuture', { n: result.skippedFuture })}</p>}
    </ConfirmAllSummary>
  );
}
