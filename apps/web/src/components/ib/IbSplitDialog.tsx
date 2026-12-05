// A split entered by hand: the ratio and the first day at the new price. Records the split and answers it for the run.
// When the run's earlier answer for that day stands, the dialog stays open to say so. `initial` fills it in (the split calendar's day
// and ratio, the ratio left empty when the calendar's text could not be read); it wins over the hold's suggestion.
import { useState, type FormEvent } from 'react';

import { ibApi } from '../../api.ib';
import type { IbSplitHoldDto } from '../../api.ib.types';
import { useT } from '../../i18n';
import { Button, ErrorNote, Field, Input, Modal } from '../ui';
import { ibWriteErrorText } from './cycleEndText';
import { useCycleEndAccept } from './useCycleEndAccept';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RATIO = 1_000_000;

const ratioPart = (text: string): number | null => {
  const n = Number(text.trim());
  return /^\d+$/.test(text.trim()) && n >= 1 && n <= MAX_RATIO ? n : null;
};

const numberText = (n: number | null): string => (n === null ? '' : String(n));

export function IbSplitDialog({
  runId,
  hold,
  today,
  initial,
  onClose,
  onDone,
}: {
  runId: number;
  hold: IbSplitHoldDto | null;
  today: string;
  initial?: { effectiveOn: string; ratioNum: number | null; ratioDen: number | null };
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const [effectiveOn, setEffectiveOn] = useState(initial?.effectiveOn ?? hold?.splitOn ?? hold?.lastDate ?? today);
  const [num, setNum] = useState(initial ? numberText(initial.ratioNum) : hold?.suggested ? String(hold.suggested.ratioNum) : '');
  const [den, setDen] = useState(initial ? numberText(initial.ratioDen) : hold?.suggested ? String(hold.suggested.ratioDen) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notApplied, setNotApplied] = useState(false);
  const { withAccept, dialog } = useCycleEndAccept();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const ratioNum = ratioPart(num);
    const ratioDen = ratioPart(den);
    if (ratioNum === null || ratioDen === null || ratioNum === ratioDen) return setError(t('ibErr.invalid-ratio'));
    if (!ISO_DATE.test(effectiveOn)) return setError(t('manualInvalidDate'));
    setBusy(true);
    try {
      const entered = await withAccept((acceptCycleEnd) => ibApi.enterSplit(runId, { effectiveOn, ratioNum, ratioDen }, { acceptCycleEnd }));
      // Cancelled at the warning: nothing was recorded.
      if (entered === null) return;
      if (entered.applied === false) setNotApplied(true);
      else onDone();
    } catch (err) {
      setError(ibWriteErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  // The split is recorded by now, so every way out of the note is "done".
  if (notApplied) {
    return (
      <Modal title={t('ib.split.title')} onClose={onDone} closeOnEscape={false}>
        <div className="space-y-3">
          <p data-testid="ibSplitNotApplied" className="text-sm">
            {t('ib.split.notApplied')}
          </p>
          <div className="flex justify-end">
            <Button variant="primary" onClick={onDone}>
              {t('close')}
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <>
      <Modal title={t('ib.split.title')} onClose={onClose} closeOnEscape={false} dismissible={!busy}>
        <form onSubmit={(e) => void submit(e)} className="space-y-3">
          {error !== null && <ErrorNote message={error} />}
          <p className="text-sm text-muted-foreground">{t('ib.split.hint')}</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('ib.split.new')}>
              <Input
                data-testid="ibSplitNum"
                value={num}
                onChange={(e) => setNum(e.target.value)}
                inputMode="numeric"
                autoFocus
                data-autofocus
              />
            </Field>
            <Field label={t('ib.split.old')}>
              <Input data-testid="ibSplitDen" value={den} onChange={(e) => setDen(e.target.value)} inputMode="numeric" />
            </Field>
          </div>
          <Field label={t('ib.split.date')}>
            <Input type="date" data-testid="ibSplitDate" value={effectiveOn} onChange={(e) => setEffectiveOn(e.target.value)} />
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
