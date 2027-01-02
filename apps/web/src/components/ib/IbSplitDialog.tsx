// A split entered by hand: the ratio and the first day at the new price. Records the split and answers it for the run.
// When the run answered that day already the server names the answer (409 `ib-split-answer-exists`) and the dialog asks whether to replace it.
// `initial` fills it in (the split calendar's day and ratio, the ratio left empty when the calendar's text could not be read); it wins over
// the open split's day and ratio.
import { useState, type FormEvent } from 'react';

import { ApiError } from '../../api';
import { ibApi } from '../../api.ib';
import type { IbSplitAnswerDto, IbSplitEntry } from '../../api.ib.types';
import type { OpenSplitDto, TodayAnswerDto } from '../../api.splitpause.types';
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import { Button, ErrorNote, Field, Input, Modal } from '../ui';
import { ibWriteErrorText } from './cycleEndText';
import { splitAnswerOf, splitAnswerText } from './ibEntryText';
import { suggestedRatio } from './ibManualFigures';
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
  hold: OpenSplitDto | null;
  today: string;
  initial?: { effectiveOn: string; ratioNum: number | null; ratioDen: number | null };
  onClose: () => void;
  /** `answer`: what the entry did about today's orders, when it resumed the run. */
  onDone: (answer?: TodayAnswerDto) => void | Promise<void>;
}) {
  const t = useT();
  const [effectiveOn, setEffectiveOn] = useState(initial?.effectiveOn ?? hold?.effectiveOn ?? today);
  const suggested = suggestedRatio(hold);
  const [num, setNum] = useState(numberText(initial ? initial.ratioNum : suggested?.after ?? null));
  const [den, setDen] = useState(numberText(initial ? initial.ratioDen : suggested?.before ?? null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The answer the day has already, while the owner is asked whether to replace it.
  const [existing, setExisting] = useState<IbSplitAnswerDto | null>(null);
  const { withAccept, dialog } = useCycleEndAccept();

  // Posts the entry (replacing the answer `replaceAnswer` names, when given); done once it is booked, the replace step when the day is answered.
  const post = async (entry: IbSplitEntry): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const entered = await withAccept((acceptCycleEnd) => ibApi.enterSplit(runId, entry, { acceptCycleEnd }));
      // Cancelled at the warning: nothing was recorded.
      if (entered !== null) await onDone(entered.today);
    } catch (err) {
      const answer = err instanceof ApiError && err.status === 409 && err.code === 'ib-split-answer-exists' ? splitAnswerOf(err.body) : null;
      if (answer !== null) setExisting(answer);
      else if (err instanceof ApiError && err.code === 'ib-split-before-fills') {
        const earliest = typeof err.body.earliest === 'string' ? err.body.earliest : null;
        setError(t('ibErr.ib-split-before-fills', { date: isoDate(earliest) }));
      } else setError(ibWriteErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const ratioNum = ratioPart(num);
    const ratioDen = ratioPart(den);
    if (ratioNum === null || ratioDen === null || ratioNum === ratioDen) return setError(t('ibErr.invalid-ratio'));
    if (!ISO_DATE.test(effectiveOn)) return setError(t('manualInvalidDate'));
    void post({ effectiveOn, ratioNum, ratioDen });
  };

  const replace = (answer: IbSplitAnswerDto) => void post({ effectiveOn, ratioNum: ratioPart(num)!, ratioDen: ratioPart(den)!, replaceAnswer: answer.id });

  if (existing !== null) {
    const cancel = () => {
      setError(null);
      setExisting(null);
    };
    return (
      <>
        <Modal title={t('ib.split.replaceTitle')} onClose={cancel} closeOnEscape={false} dismissible={!busy}>
          <div className="space-y-3">
            {error !== null && <ErrorNote message={error} />}
            <p data-testid="ibSplitReplace" className="text-sm">
              {t('ib.split.replaceText', { date: isoDate(existing.effectiveOn), answer: splitAnswerText(t, existing) })}
            </p>
            <div className="flex justify-end gap-2">
              <Button disabled={busy} onClick={cancel}>
                {t('cancel')}
              </Button>
              <Button variant="primary" busy={busy} onClick={() => replace(existing)}>
                {t('ib.split.replace')}
              </Button>
            </div>
          </div>
        </Modal>
        {dialog}
      </>
    );
  }

  return (
    <>
      <Modal title={t('ib.split.title')} onClose={onClose} closeOnEscape={false} dismissible={!busy}>
        <form onSubmit={submit} className="space-y-3">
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
