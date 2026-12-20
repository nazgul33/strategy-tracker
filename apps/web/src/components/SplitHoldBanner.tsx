// The split hold of an MR or VR run (GET /api/runs/:id/split): while the run is held, the split, the pre-fill and the three answers
// (Confirm, which sends the cash in lieu it shows and is absent while the split has no ratio, Edit figures with the ratio, No split);
// after an answer, one line with the stored figures and Take back (not for a closed run); otherwise nothing.
import { useState } from 'react';
import type { ReactNode } from 'react';

import { ApiError } from '../api';
import { runSplitsApi } from '../api.runsplits';
import type { RunSplitAnswerDto, SplitAnswerBody, SplitHoldDto } from '../api.runsplits.types';
import { errorText, type Translate } from '../errortext';
import { centsUsd, isoDate } from '../format';
import { useT } from '../i18n';
import { ratioWords } from '../splitratio';
import { useAsync } from './hooks';
import { SplitFiguresForm, type SplitFiguresBody } from './SplitFiguresForm';
import { Button, ErrorNote } from './ui';

/** An answer older than this is history, not something to take back from the run's page. */
const ANSWER_DAYS = 30;
const DAY_MS = 86_400_000;

const ratioOf = (t: Translate, s: { numerator: number | null; denominator: number | null }) =>
  s.numerator === null || s.denominator === null
    ? t('splitHold.ratioUnknown')
    : ratioWords(t, { numerator: s.numerator, denominator: s.denominator, ratioText: `${s.numerator}:${s.denominator}` });

/** `closed`: a closed run's answer is history; it has no Take back (the server refuses it too). */
export function SplitHoldBanner({ runId, closed = false, onChanged }: { runId: number; closed?: boolean; onChanged: () => void | Promise<void> }) {
  const t = useT();
  const { data, error: loadError, reload } = useAsync(() => runSplitsApi.get(runId), [runId]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  // A request that works leaves the next read to the page: `onChanged` reads the run and remounts this banner (the pages key it).
  // A refusal that says the run's state moved (409) is followed by a read here, so the pre-fill and the hold shown are current.
  const run = async (request: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await request();
      setEditing(false);
      await onChanged();
    } catch (err) {
      setError(errorText(err, t, 'splitErr'));
      if (err instanceof ApiError && err.status === 409) await reload();
    } finally {
      setBusy(false);
    }
  };

  if (loadError !== undefined && data === undefined) return <ErrorNote message={loadError} />;
  if (data === undefined) return null;

  const { hold, prefill, answers } = data;
  const answer = answers.at(-1);
  const frame = (children: ReactNode) => (
    <div data-testid="splitHoldBanner" className="space-y-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
      {children}
    </div>
  );

  if (hold !== null && prefill !== null) {
    const send = (body: Omit<SplitAnswerBody, 'effectiveOn' | 'sharesBefore'>) =>
      run(() => runSplitsApi.answer(runId, { effectiveOn: hold.effectiveOn, sharesBefore: prefill.sharesBefore, ...body }));
    const save = (figures: SplitFiguresBody) => void send({ kind: 'edited', ...figures });
    const readable = hold.numerator !== null && hold.denominator !== null && prefill.sharesAfter !== null && prefill.cashInLieuCents !== null;
    return frame(
      <>
        <h2 className="text-sm font-semibold text-warning">{t('splitHold.title')}</h2>
        <p data-testid="splitHoldText" className="text-sm">{holdText(t, hold)}</p>
        <p data-testid="splitHoldPrefill" className="text-sm tabular-nums">
          {prefill.sharesAfter !== null && prefill.cashInLieuCents !== null
            ? t('splitHold.prefill', { after: prefill.sharesAfter, before: prefill.sharesBefore, cash: centsUsd(prefill.cashInLieuCents) })
            : t('splitHold.prefillUnread', { before: prefill.sharesBefore })}
        </p>
        {error !== null && <ErrorNote message={error} />}
        {editing && (
          <SplitFiguresForm
            hold={hold}
            prefill={prefill}
            busy={busy}
            onSave={save}
            onInvalid={setError}
            onCancel={() => { setEditing(false); setError(null); }}
          />
        )}
        <div className="flex flex-wrap gap-2">
          {readable && (
            <Button variant="primary" data-testid="splitHoldConfirm" disabled={busy} onClick={() => void send({ kind: 'confirmed', cashInLieuCents: prefill.cashInLieuCents! })}>
              {t('confirm')}
            </Button>
          )}
          {prefill.sharesBefore > 0 && (
            <Button data-testid="splitHoldEdit" disabled={busy} onClick={() => { setError(null); setEditing(true); }}>
              {t('splitHold.edit')}
            </Button>
          )}
          <Button data-testid="splitHoldNone" disabled={busy} onClick={() => void send({ kind: 'none' })}>
            {t('splitHold.none')}
          </Button>
        </div>
      </>,
    );
  }

  if (hold !== null || answer === undefined || Date.now() - answer.createdAtMs > ANSWER_DAYS * DAY_MS) return null;
  return frame(
    <>
      <p data-testid="splitHoldAnswered" className="text-sm tabular-nums">{answeredText(t, answer)}</p>
      {error !== null && <ErrorNote message={error} />}
      {!closed && (
        <Button data-testid="splitHoldTakeBack" disabled={busy} onClick={() => void run(() => runSplitsApi.takeBack(runId, answer.id))}>
          {t('splitHold.takeBack')}
        </Button>
      )}
    </>,
  );
}

function holdText(t: Translate, hold: SplitHoldDto): string {
  if (hold.numerator === null || hold.denominator === null) return t('splitHold.text.unread', { date: isoDate(hold.effectiveOn) });
  return t(`splitHold.text.${hold.source}`, { ratio: ratioOf(t, hold), date: isoDate(hold.effectiveOn) });
}

function answeredText(t: Translate, a: RunSplitAnswerDto): string {
  return t(`splitHold.answered.${a.kind}`, {
    date: isoDate(a.effectiveOn),
    ratio: ratioOf(t, a),
    before: a.sharesBefore,
    after: a.sharesAfter ?? 0,
    cash: centsUsd(a.cashInLieuCents),
  });
}
