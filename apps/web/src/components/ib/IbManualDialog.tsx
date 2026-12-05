// Fix the shares and the average price from a date on, as the answer to a suspected or an assumed split. Posts a `manual`
// correction. With `fixedDate` (the day of the split being answered) the date cannot be changed.
import { useState, type FormEvent } from 'react';

import { ibApi } from '../../api.ib';
import type { IbSplitHoldDto } from '../../api.ib.types';
import { useT } from '../../i18n';
import { ungroupUsd, usdOrNull } from '../../usd';
import { Button, ErrorNote, Field, Input, Modal } from '../ui';
import { ibWriteErrorText } from './cycleEndText';
import { useCycleEndAccept } from './useCycleEndAccept';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SHARES = 2_147_483_647;

export function IbManualDialog({
  runId,
  hold,
  today,
  fixedDate,
  onClose,
  onDone,
}: {
  runId: number;
  hold: IbSplitHoldDto | null;
  today: string;
  fixedDate?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const [effectiveOn, setEffectiveOn] = useState(fixedDate ?? hold?.splitOn ?? hold?.lastDate ?? today);
  const [shares, setShares] = useState('');
  const [avgPrice, setAvgPrice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { withAccept, dialog } = useCycleEndAccept();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const count = Number(shares.trim());
    if (!/^\d+$/.test(shares.trim()) || count < 1 || count > MAX_SHARES) return setError(t('manualInvalidQty'));
    const price = usdOrNull(ungroupUsd(avgPrice));
    if (price === null) return setError(t('manualInvalidPrice'));
    if (!ISO_DATE.test(effectiveOn)) return setError(t('manualInvalidDate'));
    setBusy(true);
    try {
      const added = await withAccept((acceptCycleEnd) =>
        ibApi.addCorrection(runId, { kind: 'manual', effectiveOn, shares: count, avgPrice: price }, { acceptCycleEnd }),
      );
      // Cancelled at the warning: nothing was written.
      if (added !== null) onDone();
    } catch (err) {
      setError(ibWriteErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Modal title={t('ib.manual.title')} onClose={onClose} closeOnEscape={false} dismissible={!busy}>
        <form onSubmit={(e) => void submit(e)} className="space-y-3">
          {error !== null && <ErrorNote message={error} />}
          <p className="text-sm text-muted-foreground">{t('ib.manual.hint')}</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('manualQty')}>
              <Input
                data-testid="ibManualShares"
                value={shares}
                onChange={(e) => setShares(e.target.value)}
                inputMode="numeric"
                autoFocus
                data-autofocus
              />
            </Field>
            <Field label={t('ib.manual.avgPrice')}>
              <Input
                data-testid="ibManualAvg"
                value={avgPrice}
                onChange={(e) => setAvgPrice(e.target.value)}
                inputMode="decimal"
                placeholder="30.43"
              />
            </Field>
          </div>
          <Field label={t('ib.manual.date')}>
            <Input
              type="date"
              data-testid="ibManualDate"
              value={effectiveOn}
              readOnly={fixedDate !== undefined}
              className={fixedDate !== undefined ? 'opacity-60' : undefined}
              onChange={(e) => setEffectiveOn(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button onClick={onClose} disabled={busy}>
              {t('cancel')}
            </Button>
            <Button type="submit" variant="primary" busy={busy}>
              {t('save')}
            </Button>
          </div>
        </form>
      </Modal>
      {dialog}
    </>
  );
}
