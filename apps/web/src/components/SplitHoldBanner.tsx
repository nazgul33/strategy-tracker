// The open split of an MR or VR run (GET /api/runs/:id/split). While there is a question: how the split was found, what to cancel, the
// pre-fill and the answers (Confirm, absent while the split has no ratio; Edit figures with the ratio; No split). With nothing left to
// answer: how it was found, the answer given, what to cancel, Resume and Take back. Paused by a split with none open: the same without
// the finding. Else a recent answer with Take back, or nothing. While the run is read again: how it was found, what to cancel and a
// refusal's words only.
import { prevTradingDay } from '@st/calendar';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { ApiError } from '../api';
import type { RunDto } from '../api';
import { runSplitsApi } from '../api.runsplits';
import type { FillDayDto, RunSplitAnswerDto, SplitAnswerBody, SplitHoldDto, SplitPrefillDto } from '../api.runsplits.types';
import type { OpenSplitDto } from '../api.splitpause.types';
import { errorText, type Translate } from '../errortext';
import { centsUsd, isoDate } from '../format';
import { useT } from '../i18n';
import { ratioWords } from '../splitratio';
import { useAsync } from './hooks';
import { SplitFiguresForm, type SplitFiguresBody } from './SplitFiguresForm';
import { causeOf, foundText, SplitPauseLine } from './SplitPauseLine';
import { bannerOwnsResume, CancelOrders, namesOrders, SplitResume } from './SplitPauseParts';
import type { FilledKey } from './SplitPauseParts';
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
  /** The open split as the page's own read of the run has it: a change of it, or of the run's status, reads the banner's view again. */
  splitHold?: OpenSplitDto | null;
  /** The view could not be read, so the banner has no Resume to offer and the page's header keeps its own. */
  onReadFailed?: (failed: boolean) => void;
  /** Whether the banner shows a list of orders to cancel, for what else on the page points at it. */
  onListed?: (listed: boolean) => void;
  /** The page's own read of the run failed, so the run it has may be older than what the banner read. */
  stale?: boolean;
  /** The page is reading the run again: what the banner has may have been done. */
  rereading?: boolean;
  /** An answer was refused because the run moved: the page reads it again. */
  onMoved?: () => Promise<void>;
  /** A closed run's answer is history; it has no Take back (the server refuses it too). */
  closed?: boolean;
  onChanged: () => void | Promise<void>;
  /** What an answer or a take-back did, for the page to show: the banner is remounted by then. */
  onNote: (note: SplitNote) => void;
  onResume: () => Promise<void>;
}

export function SplitHoldBanner(
  { runId, run, splitHold, closed = false, stale = false, rereading = false, onReadFailed, onListed, onMoved, onChanged, onNote, onResume }: SplitHoldBannerProps,
) {
  const t = useT();
  const { data, error: loadError, loading, reload } = useAsync(() => runSplitsApi.get(runId), [runId, run.status, run.pauseCause, splitHold]);
  const failed = loadError !== undefined;
  useEffect(() => onReadFailed?.(failed), [failed, onReadFailed]);
  // not the old view while it is read again: it would be worded for the run as it was
  const view = failed || loading ? undefined : data;
  const paused = run.status === 'paused';
  // an older run may say "paused" after an answer resumed it: then only a list of orders, which comes with a paused run, says it still is
  const nothingOpen = view?.hold === null && paused && run.pauseCause === 'split' && (!stale || Boolean(view.cancel));
  const listed = (view?.cancel?.orders.length ?? 0) > 0 && (view!.hold !== null || nothingOpen);
  useEffect(() => onListed?.(listed), [listed, onListed]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  // A request that works leaves the next read to the page: `onChanged` reads the run and remounts this banner (the pages key it).
  // A refusal that says the run's state moved (409) is followed by a read of the run and one here, so that what is shown is current.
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
      if (err instanceof ApiError && err.status === 409) {
        await onMoved?.();
        await reload();
      }
    } finally {
      setBusy(false);
    }
  };

  if (failed) {
    return (
      <div className="flex items-center gap-3">
        <ErrorNote message={loadError} />
        <Button data-testid="splitHoldRetry" onClick={() => void reload()}>{t('retry')}</Button>
      </div>
    );
  }
  if (view === undefined) return null;

  const { hold, fillsAfter, prefill, answers, cancel } = view;
  const answer = answers.at(-1);
  const recent = answer !== undefined && Date.now() - answer.createdAtMs <= ANSWER_DAYS * DAY_MS ? answer : undefined;
  const ownsResume = bannerOwnsResume(run, splitHold);
  // a run he paused himself takes no screenshot
  const filledKey: FilledKey = hold === null || prefill === null ? 'splitPause.cancel.filled'
    : paused && run.pauseCause === null ? 'splitPause.cancel.filledAfter' : 'splitPause.cancel.filledShot';
  const frame = (children: ReactNode) => (
    <div data-testid="splitHoldBanner" className="space-y-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
      {children}
    </div>
  );
  const heading = (split: SplitHoldDto | null) => (
    <h2 className="text-sm font-semibold text-warning">
      <SplitPauseLine split={split} pauseCause={causeOf(run)} />
    </h2>
  );
  const answered = (a: RunSplitAnswerDto) => (
    <p data-testid="splitHoldAnswered" className="text-sm tabular-nums">{answeredText(t, a)}</p>
  );
  const takeBack = (a: RunSplitAnswerDto, off = false) =>
    !closed && (
      <Button
        data-testid="splitHoldTakeBack"
        disabled={busy || off}
        onClick={() => void send(async () => ({ key: 'splitPause.takenBack', params: { shares: await runSplitsApi.takeBack(runId, a.id) } }))}
      >
        {t('splitHold.takeBack')}
      </Button>
    );

  const resumeAndTakeBack = (a: RunSplitAnswerDto | undefined) =>
    ownsResume ? (
      <SplitResume testId="splitHoldResume" onResume={onResume} disabled={busy}>
        {(resuming) => a !== undefined && takeBack(a, resuming)}
      </SplitResume>
    ) : (
      a !== undefined && takeBack(a)
    );

  // Read again by the page, or here after a refusal (`busy` with its words up): only what stays true is left.
  if (rereading || (busy && error !== null)) {
    // a removal's sentence, and that of a split he entered himself, ask him to act
    const found = hold !== null && hold.source !== 'owner' ? hold : null;
    const orders = (hold !== null || nothingOpen) && (cancel?.unreadable || (cancel?.orders.length ?? 0) > 0) ? cancel : null;
    if (found === null && orders === null && error === null) return null;
    return frame(
      <>
        {found !== null && <p data-testid="splitHoldText" className="text-sm tabular-nums">{foundText(t, found, run.ticker)}</p>}
        <CancelOrders list={orders} filledKey={filledKey} />
        {error !== null && <ErrorNote message={error} />}
      </>,
    );
  }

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
        <CancelOrders list={cancel} filledKey={filledKey} />
        {/* with no shares and such fills, the fills line says it all: nothing can be confirmed before they are gone */}
        {!(blocked && prefill.sharesBefore === 0) && (
          <p data-testid="splitHoldPrefill" className="text-sm tabular-nums">{prefillText(t, prefill, readable, namesOrders(cancel))}</p>
        )}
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
            <Button variant="primary" data-testid="splitHoldConfirm" disabled={busy || blocked} onClick={() => void give({ kind: 'confirmed', sharesAfter: prefill.sharesAfter!, cashInLieuCents: prefill.cashInLieuCents! })}>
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
        <CancelOrders list={cancel} />
        {error !== null && <ErrorNote message={error} />}
        {resumeAndTakeBack(answer)}
      </>,
    );
  }

  if (nothingOpen) {
    return frame(
      <>
        {heading(null)}
        {recent !== undefined && answered(recent)}
        <CancelOrders list={cancel} />
        {error !== null && <ErrorNote message={error} />}
        {resumeAndTakeBack(recent)}
      </>,
    );
  }

  if (recent === undefined) return null;
  return frame(
    <>
      {answered(recent)}
      {error !== null && <ErrorNote message={error} />}
      {takeBack(recent)}
    </>,
  );
}

/** A split he entered himself is worded as his; any other by how it was found. */
function holdText(t: Translate, hold: SplitHoldDto, ticker: string): string {
  if (hold.found !== 'recorded' || hold.source !== 'owner') return foundText(t, hold, ticker);
  return t('splitHold.text.owner', { ratio: ratioOf(t, hold), date: isoDate(hold.effectiveOn) });
}

/** What the figures become; a run with no shares has none, and says what is left to do. `listed`: the orders above have spoken of a fill. */
function prefillText(t: Translate, prefill: SplitPrefillDto, readable: boolean, listed: boolean): string {
  if (prefill.sharesBefore === 0) return t(!readable ? 'splitHold.noSharesNoRatio' : listed ? 'splitHold.noSharesListed' : 'splitHold.noShares');
  const { sharesAfter: after, sharesBefore: before, cashInLieuCents: cash } = prefill;
  return after !== null && cash !== null
    ? t('splitHold.prefill', { after, before, cash: centsUsd(cash) })
    : t('splitHold.prefillUnread', { before });
}

function fillsText(t: Translate, days: FillDayDto[]): string {
  return t('splitPause.fillsAfter', {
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
