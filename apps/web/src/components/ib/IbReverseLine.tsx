// The reverse-mode threshold under the run's stats, and the change that applies from a later day, which the owner can take back
// (nothing is sent: it only removes the change). A closed run shows the change without the button.
import { useState } from 'react';

import { ApiError } from '../../api';
import { ibApi } from '../../api.ib';
import type { IbReverseDto } from '../../api.ib.types';
import { errorText } from '../../errortext';
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import { reverseInputText } from './reverseText';

export function IbReverseLine({
  runId,
  reverse,
  closed,
  onChanged,
}: {
  runId: number;
  reverse: IbReverseDto | undefined;
  closed: boolean;
  onChanged: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  if (reverse === undefined) return null;

  const worded = (tenths: number, isDefault: boolean) => {
    const value = reverseInputText(tenths);
    return isDefault ? t('ib.summary.reverseDefault', { value }) : value;
  };
  const { pending } = reverse;

  const takeBack = async () => {
    if (pending === null) return;
    setBusy(true);
    setNote(null);
    try {
      await ibApi.takeBackReverseChange(runId, pending.from);
      onChanged();
    } catch (err) {
      setNote(err instanceof ApiError && err.status === 404 ? t('ib.summary.reverseGone') : errorText(err, t, 'ibErr'));
      if (err instanceof ApiError && (err.status === 404 || err.status === 409)) onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1">
      <p data-testid="ibReverseLine" className="text-sm text-muted-foreground">
        {t('ib.summary.reverse', { value: worded(reverse.aboveTenths, reverse.isDefault) })}
        {reverse.onPrice && ` ${t('ib.summary.reversePrice')}`}
        {pending !== null && (
          <>
            {' ('}
            {t('ib.summary.reverseFrom', { date: isoDate(pending.from), value: worded(pending.aboveTenths, pending.isDefault) })}
            {pending.onPrice !== reverse.onPrice && `, ${t(pending.onPrice ? 'ib.summary.reversePriceOn' : 'ib.summary.reversePriceOff')}`}
            {!closed && (
              <>
                {', '}
                <button
                  type="button"
                  data-testid="ibReverseTakeBack"
                  className="text-sm text-muted-foreground underline disabled:opacity-50"
                  disabled={busy}
                  onClick={() => void takeBack()}
                >
                  {t('ib.summary.reverseTakeBack')}
                </button>
              </>
            )}
            {')'}
          </>
        )}
      </p>
      {note !== null && (
        <p data-testid="ibReverseNote" role="status" className="text-sm text-warning">
          {note}
        </p>
      )}
    </div>
  );
}
