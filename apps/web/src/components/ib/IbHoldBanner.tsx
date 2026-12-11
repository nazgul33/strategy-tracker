// Shown while a run waits for an answer about a suspected split: why it is held, the two closes and the three ways to answer.
import { useState } from 'react';

import { ibApi } from '../../api.ib';
import type { IbBooksDto, IbRunDto, IbSplitHoldDto } from '../../api.ib.types';
import { isoDate, priceUsd } from '../../format';
import { useT } from '../../i18n';
import { Button, ErrorNote, Modal } from '../ui';
import { ibWriteErrorText } from './cycleEndText';
import { IbManualDialog } from './IbManualDialog';
import { heldBooks, knownRatio } from './ibManualFigures';
import { IbSplitDialog } from './IbSplitDialog';
import { useCycleEndAccept } from './useCycleEndAccept';

type Open = 'split' | 'manual' | 'none' | null;

export function IbHoldBanner({
  run,
  hold,
  books,
  today,
  onChanged,
}: {
  run: IbRunDto;
  hold: IbSplitHoldDto | null;
  /** The run's books: with the hold's suggested ratio they fill "Fix shares and price". */
  books?: IbBooksDto | null;
  today: string;
  /** Reads the run again; the banner stays busy until it has resolved. */
  onChanged: () => Promise<void>;
}) {
  const t = useT();
  const [open, setOpen] = useState<Open>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { withAccept, dialog } = useCycleEndAccept();

  if (run.holdReason === null) return null;

  const done = async () => {
    setOpen(null);
    setBusy(true);
    try {
      await onChanged();
    } finally {
      setBusy(false);
    }
  };

  const noSplit = async () => {
    setBusy(true);
    setError(null);
    try {
      const added = await withAccept((acceptCycleEnd) => ibApi.addCorrection(run.id, { kind: 'none' }, { acceptCycleEnd }));
      // Cancelled at the warning: nothing was written.
      if (added !== null) await done();
    } catch (err) {
      setError(ibWriteErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  const dialogProps = { runId: run.id, hold, today, onClose: () => setOpen(null), onDone: done };
  const premarket = hold?.trigger === 'premarket';
  // A hold stored with its trigger is worded by it, whatever prices are stored now; one stored before that is read from the two closes: only with both known did prices move like a split.
  const moved = hold?.trigger != null ? hold.trigger === 'closes' : hold !== null && hold.prevClose !== null && hold.lastClose !== null;
  const textKey = premarket ? 'ib.hold.textPremarket' : moved ? 'ib.hold.text' : 'ib.hold.textNoBars';

  return (
    <div data-testid="ibHoldBanner" className="space-y-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
      <div>
        <h2 className="text-sm font-semibold text-warning">{t('ib.hold.title')}</h2>
        <p data-testid="ibHoldText" className="mt-1 text-sm">
          {t(textKey)}
        </p>
        {hold !== null && (
          <p data-testid={premarket ? 'ibHoldPremarket' : 'ibHoldCloses'} className="mt-1 text-sm tabular-nums">
            {premarket
              ? t('ib.hold.premarket', {
                  lastDate: isoDate(hold.prevDate),
                  lastClose: priceUsd(hold.prevClose),
                  date: isoDate(hold.lastDate),
                  price: priceUsd(hold.lastClose),
                })
              : t('ib.hold.closes', {
                  prevDate: isoDate(hold.prevDate),
                  prevClose: priceUsd(hold.prevClose),
                  lastDate: isoDate(hold.lastDate),
                  lastClose: priceUsd(hold.lastClose),
                })}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy} onClick={() => setOpen('split')}>
          {t('ib.hold.enterSplit')}
        </Button>
        <Button disabled={busy} onClick={() => setOpen('manual')}>
          {t('ib.hold.fixShares')}
        </Button>
        <Button
          disabled={busy}
          onClick={() => {
            setError(null);
            setOpen('none');
          }}
        >
          {t('ib.hold.noSplit')}
        </Button>
      </div>
      {open === 'split' && <IbSplitDialog {...dialogProps} />}
      {open === 'manual' && (
        <IbManualDialog
          {...dialogProps}
          ratio={knownRatio(hold?.suggested?.ratioNum, hold?.suggested?.ratioDen)}
          booksBefore={heldBooks(books, hold?.prevClose ?? null)}
        />
      )}
      {open === 'none' && (
        <Modal title={t('ib.hold.noSplit')} onClose={() => setOpen(null)} closeOnEscape={false} dismissible={!busy}>
          <div className="space-y-3">
            {error !== null && <ErrorNote message={error} />}
            <p className="text-sm">{t('ib.hold.noSplitConfirm')}</p>
            <div className="flex justify-end gap-2">
              <Button disabled={busy} onClick={() => setOpen(null)}>
                {t('cancel')}
              </Button>
              <Button variant="primary" busy={busy} onClick={() => void noSplit()}>
                {t('confirm')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {dialog}
    </div>
  );
}
