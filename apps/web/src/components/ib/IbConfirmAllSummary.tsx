// What Confirm all as expected did: how many rows were booked, each refused row with its reason, the kinds of row it left
// the stop of a day that would end the cycle or could not be booked, and whether the orders were sent again and reached Telegram.
import { ApiError, type ApiErrorCode } from '../../api';
import type { IbConfirmAllResult, IbPendingDto } from '../../api.ib.pending.types';
import { errorText } from '../../errortext';
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import { pendingFillText } from './ibPendingRowText';
import { resentText } from './ibText';

/** `rows` is the list as it was before Confirm all: the server names a refused row by id only. */
export function IbConfirmAllSummary({ result, rows }: { result: IbConfirmAllResult; rows: IbPendingDto[] }) {
  const t = useT();

  // The row's `closedOn` (with `ib-run-closed-after`) is the body `errorText` words as the date.
  const codeText = (code: string, closedOn?: string): string =>
    errorText(new ApiError(code === 'ib-not-pending' ? 409 : 422, code as ApiErrorCode, closedOn === undefined ? {} : { closedOn }), t, 'ibErr');

  const fillText = (id: number): string => {
    const row = rows.find((r) => r.id === id);
    return row ? pendingFillText(t, row) : `#${id}`;
  };

  const resent = resentText(t, result);

  return (
    <div role="status" data-testid="ibConfirmAllSummary" className="mb-3 rounded-md bg-muted px-2 py-1.5 text-sm">
      <p data-testid="ibConfirmAllBooked">{t('ib.confirmAll.booked', { n: result.confirmed })}</p>
      {result.refused.length > 0 && (
        <>
          <p>{t('ib.confirmAll.refusedHead')}</p>
          <ul data-testid="ibConfirmAllRefused">
            {result.refused.map((r) => (
              <li key={r.id}>
                {r.by === undefined
                  ? t('ib.confirmAll.refusedRow', { fill: fillText(r.id), reason: codeText(r.error, r.closedOn) })
                  : t('ib.confirmAll.heldRow', { fill: fillText(r.id), other: fillText(r.by) })}
              </li>
            ))}
          </ul>
        </>
      )}
      {result.skippedClosedCycle > 0 && <p>{t('ib.confirmAll.leftClosedCycle', { n: result.skippedClosedCycle })}</p>}
      {result.skippedSettledByHand > 0 && <p>{t('ib.confirmAll.leftSettledByHand', { n: result.skippedSettledByHand })}</p>}
      {result.skippedDuplicates > 0 && <p>{t('ib.confirmAll.leftDuplicates', { n: result.skippedDuplicates })}</p>}
      {result.skippedUndated > 0 && <p>{t('ib.confirmAll.leftUndated', { n: result.skippedUndated })}</p>}
      {result.skippedLabel > 0 && <p>{t('ib.confirmAll.leftLabel', { n: result.skippedLabel })}</p>}
      {result.cycleEnds !== null && <p>{t('ib.confirmAll.cycleEnds', { date: isoDate(result.cycleEnds.date), seq: result.cycleEnds.seq })}</p>}
      {result.cycleEndBlocked !== null && <p>{t('ib.confirmAll.cycleEndBlocked', { date: isoDate(result.cycleEndBlocked.date) })}</p>}
      {resent !== null && <p>{resent}</p>}
    </div>
  );
}
