// An IB run's open split: how it was found and what it offers. A question takes the split, fixed figures or "no split"; a split
// recorded after "no split" takes "Count the split" or "No split, I am sure"; with nothing to answer the count is compared and the
// run resumed.
import { useState } from 'react';

import { ApiError } from '../../api';
import { ibApi } from '../../api.ib';
import type { IbBooksDto, IbRunDto } from '../../api.ib.types';
import type { OpenSplitDto, TodayAnswerDto } from '../../api.splitpause.types';
import { errorText } from '../../errortext';
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import { causeOf, foundText, SplitPauseLine } from '../SplitPauseLine';
import type { SplitNote } from '../TodayAnswerNote';
import { Button, ErrorNote, Modal } from '../ui';
import { ibWriteErrorText } from './cycleEndText';
import { IbManualDialog } from './IbManualDialog';
import { heldBooks, suggestedRatio } from './ibManualFigures';
import { IbSplitDialog } from './IbSplitDialog';
import { useConfirmAction } from './useConfirmAction';
import { useCycleEndAccept } from './useCycleEndAccept';

type Open = 'split' | 'manual' | 'none' | null;

/** Keyed on the split's day: what was refused or said about one split is not shown over the next. */
export function IbHoldBanner({ hold, ...props }: Props) {
  return hold === null ? null : <HoldBanner key={hold.effectiveOn} hold={hold} {...props} />;
}

/** "No split, I am sure" was stored, and the server names another denied split, which has its own question. */
function nextDenied(err: unknown, ticker: string): SplitNote | null {
  if (!(err instanceof ApiError) || err.code !== 'split-unanswered') return null;
  const split = err.body.split as OpenSplitDto | undefined;
  if (split?.found !== 'recorded') return null;
  const params = { ticker, num: split.numerator ?? '', den: split.denominator ?? '', day: isoDate(split.effectiveOn) };
  return { key: 'splitPause.oneMore', params, openOn: split.effectiveOn };
}

interface Props {
  run: IbRunDto;
  hold: OpenSplitDto | null;
  /** The run's books: with the split's ratio they fill "Fix shares and price". */
  books?: IbBooksDto | null;
  today: string;
  /** Reads the run again; the banner stays busy until it has resolved. */
  onChanged: () => Promise<void>;
  /** What an answer did, for the page to show: the banner may be gone by then. */
  onNote?: (note: SplitNote) => void;
  onResume?: () => Promise<void>;
}

function HoldBanner({ run, hold, books, today, onChanged, onNote, onResume }: Props & { hold: OpenSplitDto }) {
  const t = useT();
  const words = (err: unknown) =>
    err instanceof ApiError && (err.code === 'split-unanswered' || err.code === 'split-counted')
      ? errorText(err, t, undefined, run.ticker)
      : ibWriteErrorText(err, t);
  const { open, ask: setOpen, busy: confirming, error, done, run: confirm } = useConfirmAction<NonNullable<Open>>(onChanged, words);
  const { withAccept, dialog } = useCycleEndAccept();
  const [acting, setActing] = useState(false);
  const [actError, setActError] = useState<string | null>(null);
  // The server cannot remove the "no split" of an ended cycle: the figures are then entered by hand.
  const [countRefused, setCountRefused] = useState(false);
  const busy = confirming || acting;

  const noteToday = (answer: TodayAnswerDto | undefined) => {
    if (answer !== undefined) onNote?.({ today: answer });
  };

  // Cancelled at the warning (`null`): nothing was written.
  const noSplit = () =>
    confirm(async () => {
      const added = await withAccept((acceptCycleEnd) => ibApi.addCorrection(run.id, { kind: 'none' }, { acceptCycleEnd }));
      if (added === null) return false;
      noteToday(added.today);
      return true;
    });

  const act = async (request: () => Promise<void>) => {
    setActing(true);
    setActError(null);
    try {
      await request();
      await onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ib-cycle-closed') setCountRefused(true);
      else setActError(words(err));
      if (err instanceof ApiError && err.status === 409) await onChanged();
    } finally {
      setActing(false);
    }
  };
  const count = () =>
    act(async () => {
      // not inside `onNote?.(...)`: without an `onNote` that call would skip the request too
      const { shares } = await ibApi.countSplit(run.id);
      onNote?.({ key: 'splitPause.counted', params: { shares } });
    });
  const sure = () =>
    act(async () => {
      try {
        noteToday(await ibApi.confirmNoSplit(run.id));
      } catch (err) {
        const next = nextDenied(err, run.ticker);
        if (next === null) throw err;
        onNote?.(next);
      }
    });
  const resume = async () => {
    setActing(true);
    try {
      await onResume?.();
    } finally {
      setActing(false);
    }
  };

  const denied = hold.question && hold.found === 'recorded';
  const asked = hold.question && !denied;
  const dialogDone = (answer?: TodayAnswerDto) => {
    noteToday(answer);
    return done();
  };
  const dialogProps = { runId: run.id, hold, today, onClose: () => setOpen(null), onDone: dialogDone };
  const fixShares = (
    <Button disabled={busy} onClick={() => setOpen('manual')}>
      {t('ib.hold.fixShares')}
    </Button>
  );

  return (
    <div data-testid="ibHoldBanner" className="space-y-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
      <div className="space-y-1">
        <h2 className="text-sm font-semibold text-warning">
          <SplitPauseLine split={hold} pauseCause={causeOf(run)} />
        </h2>
        <p data-testid="ibHoldText" className="text-sm tabular-nums">
          {foundText(t, hold, run.ticker)}
        </p>
        {denied && books && (
          <p data-testid="ibHoldAfterNone" className="text-sm">
            {t('splitPause.afterNone', { shares: books.shares })}
          </p>
        )}
        {!hold.question && books && (
          <p data-testid="ibHoldCounts" className="text-sm">
            {t('splitPause.countsNow', { shares: books.shares })}
            {hold.found !== 'removed' && ` ${t('splitPause.compare')}`}
          </p>
        )}
        {asked && (
          <p data-testid="ibHoldAsk" className="text-sm">
            {t('splitPause.ib.enterOrNone')}
          </p>
        )}
      </div>
      {denied && countRefused && <ErrorNote message={t('splitPause.countRefused')} />}
      {actError !== null && <ErrorNote message={actError} />}
      <div className="flex flex-wrap gap-2">
        {asked && (
          <>
            <Button variant="primary" disabled={busy} onClick={() => setOpen('split')}>
              {t('ib.hold.enterSplit')}
            </Button>
            {fixShares}
            <Button disabled={busy} onClick={() => setOpen('none')}>
              {t('ib.hold.noSplit')}
            </Button>
          </>
        )}
        {denied && (
          <>
            <Button variant="primary" disabled={busy} onClick={() => void count()}>
              {t('splitPause.btn.count')}
            </Button>
            <Button disabled={busy} onClick={() => void sure()}>
              {t('splitPause.btn.sure')}
            </Button>
            {countRefused && fixShares}
          </>
        )}
        {!hold.question && run.status === 'paused' && (
          <Button variant="primary" disabled={busy} onClick={() => void resume()}>
            {t('splitPause.btn.resume')}
          </Button>
        )}
      </div>
      {open === 'split' && <IbSplitDialog {...dialogProps} />}
      {open === 'manual' && <IbManualDialog {...dialogProps} ratio={suggestedRatio(hold)} booksBefore={heldBooks(books, hold.seen?.before ?? null)} />}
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
