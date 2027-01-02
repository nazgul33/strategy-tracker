// The open split of an MR or VR run (GET /api/runs/:id/split). While there is a question: how the split was found, the pre-fill and the
// answers (Confirm, absent while the split has no ratio; Edit figures with the ratio; No split). With nothing left to answer: the
// answer given, Take back and Resume. Without an open split: a recent answer with Take back, otherwise nothing.
import { prevTradingDay } from '@st/calendar';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { ApiError } from '../api';
import type { RunDto } from '../api';
import { runSplitsApi } from '../api.runsplits';
import type { FillDayDto, RunSplitAnswerDto, SplitAnswerBody, SplitHoldDto } from '../api.runsplits.types';
import { errorText, type Translate } from '../errortext';
import { centsUsd, isoDate } from '../format';
import { useT } from '../i18n';
import { ratioWords } from '../splitratio';
import { useAsync } from './hooks';
import { SplitFiguresForm, type SplitFiguresBody } from './SplitFiguresForm';
import { causeOf, foundText, SplitPauseLine } from './SplitPauseLine';
import type { SplitNote } from './TodayAnswerNote';
import { Button, ErrorNote } from './ui';

/** An answer older than this is history, not something to take back from the run's page. */
const ANSWER_DAYS = 30;
const DAY_MS = 86_400_000;

const ratioOf = (t: Translate, s: { numerator: number | null; denominator: number | null }) =>
  s.numerator === null || s.denominator === null
    ? t('splitHold.ratioUnknown')
    : ratioWords(t, { numerator: s.numerator, denominator: s.denominator, ratioText: `${s.numerator}:${s.denominator}` });

/** Whether two days are within three trading days of each other, which makes them one split (the server's rule). */
function nearDay(a: string, b: string): boolean {
  const [earlier, later] = a <= b ? [a, b] : [b, a];
  return earlier >= prevTradingDay(prevTradingDay(prevTradingDay(later)));
}

interface SplitHoldBannerProps {
  runId: number;
  run: Pick<RunDto, 'ticker' | 'status' | 'pauseCause'>;
  /** A closed run's answer is history; it has no Take back (the server refuses it too). */
  closed?: boolean;
  onChanged: () => void | Promise<void>;
  /** What an answer or a take-back did, for the page to show: the banner is remounted by then. */
  onNote: (note: SplitNote) => void;
  onResume: () => Promise<void>;
}

export function SplitHoldBanner({ runId, run, closed = false, onChanged, onNote, onResume }: SplitHoldBannerProps) {
  const t = useT();
  const { data, error: loadError, reload } = useAsync(() => runSplitsApi.get(runId), [runId]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  // A request that works leaves the next read to the page: `onChanged` reads the run and remounts this banner (the pages key it).
  // A refusal that says the run's state moved (409) is followed by a read here, so the pre-fill and the hold shown are current.
  const send = async (request: () => Promise<SplitNote>) => {
    setBusy(true);
    setError(null);
    try {
      onNote(await request());
      setEditing(false);
      await onChanged();
    } catch (err) {
      const stays = err instanceof ApiError && err.code === 'split-answer-used' && run.status === 'paused';
      setError(stays ? t('splitPause.answerStays') : errorText(err, t, 'splitErr', run.ticker));
      if (err instanceof ApiError && err.status === 409) await reload();
    } finally {
      setBusy(false);
    }
  };
  const resume = async () => {
    setBusy(true);
    try {
      await onResume();
    } finally {
      setBusy(false);
    }
  };

  if (loadError !== undefined && data === undefined) return <ErrorNote message={loadError} />;
  if (data === undefined) return null;

  const { hold, fillsAfter, prefill, answers } = data;
  const answer = answers.at(-1);
  const frame = (children: ReactNode) => (
    <div data-testid="splitHoldBanner" className="space-y-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
      {children}
    </div>
  );
  const heading = (split: SplitHoldDto) => (
    <h2 className="text-sm font-semibold text-warning">
      <SplitPauseLine split={split} pauseCause={causeOf(run)} />
    </h2>
  );
  const answered = (a: RunSplitAnswerDto) => (
    <p data-testid="splitHoldAnswered" className="text-sm tabular-nums">{answeredText(t, a)}</p>
  );
  const takeBack = (a: RunSplitAnswerDto) =>
    !closed && (
      <Button
        data-testid="splitHoldTakeBack"
        disabled={busy}
        onClick={() => void send(async () => ({ key: 'splitPause.takenBack', params: { shares: await runSplitsApi.takeBack(runId, a.id) } }))}
      >
        {t('splitHold.takeBack')}
      </Button>
    );

  if (hold !== null && prefill !== null) {
    const give = (body: Omit<SplitAnswerBody, 'effectiveOn' | 'sharesBefore'>) =>
      send(async () => {
        const { today, cycleKept } = await runSplitsApi.answer(runId, { effectiveOn: hold.effectiveOn, sharesBefore: prefill.sharesBefore, ...body });
        return { today, cycleKept };
      });
    const save = (figures: SplitFiguresBody) => void give({ kind: 'edited', ...figures });
    const readable = hold.numerator !== null && hold.denominator !== null && prefill.sharesAfter !== null && prefill.cashInLieuCents !== null;
    // A fill dated on or after the split has to go before a split can be answered; "No split" does not wait for it.
    const blocked = fillsAfter.length > 0;
    const denied = hold.recorded && answers.some((a) => a.kind === 'none' && nearDay(a.effectiveOn, hold.effectiveOn));
    return frame(
      <>
        {heading(hold)}
        <p data-testid="splitHoldText" className="text-sm tabular-nums">{holdText(t, hold, run.ticker)}</p>
        {denied && (
          <p data-testid="splitHoldAfterNone" className="text-sm">
            {/* a VR count leaves out the fills dated on or after the split, so with any it is not what the run holds */}
            {blocked ? t('splitPause.afterNoneNoCount') : t('splitPause.afterNone', { shares: prefill.sharesBefore })}
          </p>
        )}
        <p data-testid="splitHoldPrefill" className="text-sm tabular-nums">
          {prefill.sharesAfter !== null && prefill.cashInLieuCents !== null
            ? t('splitHold.prefill', { after: prefill.sharesAfter, before: prefill.sharesBefore, cash: centsUsd(prefill.cashInLieuCents) })
            : t('splitHold.prefillUnread', { before: prefill.sharesBefore })}
        </p>
        {blocked && <p data-testid="splitHoldFillsAfter" className="text-sm text-warning">{fillsText(t, fillsAfter)}</p>}
        {error !== null && <ErrorNote message={error} />}
        {editing && (
          <SplitFiguresForm
            // a split that changed under the form (read again after a 409) starts it over: old figures must not answer a new split
            key={[hold.effectiveOn, hold.numerator, hold.denominator, prefill.sharesBefore, prefill.sharesAfter, prefill.cashInLieuCents].join('|')}
            hold={hold}
            prefill={prefill}
            busy={busy || blocked}
            onSave={save}
            onInvalid={setError}
            onCancel={() => { setEditing(false); setError(null); }}
          />
        )}
        <div className="flex flex-wrap gap-2">
          {readable && (
            <Button variant="primary" data-testid="splitHoldConfirm" disabled={busy || blocked} onClick={() => void give({ kind: 'confirmed', cashInLieuCents: prefill.cashInLieuCents! })}>
              {t('confirm')}
            </Button>
          )}
          {(prefill.sharesBefore > 0 || !readable) && (
            <Button data-testid="splitHoldEdit" disabled={busy || blocked} onClick={() => { setError(null); setEditing(true); }}>
              {t('splitHold.edit')}
            </Button>
          )}
          <Button data-testid="splitHoldNone" disabled={busy} onClick={() => void give({ kind: 'none' })}>
            {t('splitHold.none')}
          </Button>
        </div>
      </>,
    );
  }

  if (hold !== null) {
    return frame(
      <>
        {heading(hold)}
        <p data-testid="splitHoldText" className="text-sm tabular-nums">{foundText(t, hold, run.ticker)}</p>
        {answer !== undefined && answered(answer)}
        {error !== null && <ErrorNote message={error} />}
        <div className="flex flex-wrap gap-2">
          {run.status === 'paused' && (
            <Button variant="primary" data-testid="splitHoldResume" disabled={busy} onClick={() => void resume()}>
              {t('splitPause.btn.resume')}
            </Button>
          )}
          {answer !== undefined && takeBack(answer)}
        </div>
      </>,
    );
  }

  if (answer === undefined || Date.now() - answer.createdAtMs > ANSWER_DAYS * DAY_MS) return null;
  return frame(
    <>
      {answered(answer)}
      {error !== null && <ErrorNote message={error} />}
      {takeBack(answer)}
    </>,
  );
}

/** A split he entered himself is worded as his; any other by how it was found. */
function holdText(t: Translate, hold: SplitHoldDto, ticker: string): string {
  if (hold.found !== 'recorded' || hold.source !== 'owner') return foundText(t, hold, ticker);
  return t('splitHold.text.owner', { ratio: ratioOf(t, hold), date: isoDate(hold.effectiveOn) });
}

function fillsText(t: Translate, days: FillDayDto[]): string {
  const count = days.reduce((n, d) => n + d.count, 0);
  return t(count === 1 ? 'splitPause.fillsAfterOne' : 'splitPause.fillsAfter', {
    count,
    days: days.map((d) => t('splitPause.fillsDay', { count: d.count, day: isoDate(d.date) })).join(', '),
  });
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
