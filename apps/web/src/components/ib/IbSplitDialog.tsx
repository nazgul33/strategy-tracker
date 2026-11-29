// A split entered by hand: the ratio and the first day at the new price. Records the split and answers it for the run.
import { useState, type FormEvent } from 'react';

import { ibApi } from '../../api.ib';
import type { IbSplitHoldDto } from '../../api.ib.types';
import { errorText } from '../../errortext';
import { useT } from '../../i18n';
import { Button, ErrorNote, Field, Input, Modal } from '../ui';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RATIO = 1_000_000;

const ratioPart = (text: string): number | null => {
  const n = Number(text.trim());
  return /^\d+$/.test(text.trim()) && n >= 1 && n <= MAX_RATIO ? n : null;
};

export function IbSplitDialog({
  runId,
  hold,
  today,
  onClose,
  onDone,
}: {
  runId: number;
  hold: IbSplitHoldDto | null;
  today: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const [effectiveOn, setEffectiveOn] = useState(hold?.lastDate ?? today);
  const [num, setNum] = useState(hold?.suggested ? String(hold.suggested.ratioNum) : '');
  const [den, setDen] = useState(hold?.suggested ? String(hold.suggested.ratioDen) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      await ibApi.enterSplit(runId, { effectiveOn, ratioNum, ratioDen });
      onDone();
    } catch (err) {
      setError(errorText(err, t, 'ibErr'));
    } finally {
      setBusy(false);
    }
  };

  return (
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
  );
}
