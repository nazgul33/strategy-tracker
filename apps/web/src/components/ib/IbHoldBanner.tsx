// An IB run's open split: how it was found, what to cancel at the broker and what it offers. A question takes the split, fixed figures
// or "no split"; a split recorded after "no split" takes "Count the split" or "No split, I am sure"; with nothing to answer the count is
// compared and the run resumed. A run its split paused with none open any more gets its Resume here too.
import { useState } from 'react';

import { ApiError } from '../../api';
import { ibApi } from '../../api.ib';
import type { IbAssumedSplitDto, IbBooksDto, IbDayCancelDto, IbRunDto } from '../../api.ib.types';
import type { OpenSplitDto, TodayAnswerDto } from '../../api.splitpause.types';
import { errorText } from '../../errortext';
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import { causeOf, foundText, SplitPauseLine } from '../SplitPauseLine';
import { bannerOwnsResume, CancelOrders, SplitResume } from '../SplitPauseParts';
import type { SplitNote } from '../TodayAnswerNote';
import { Button, ErrorNote, Modal } from '../ui';
import { ibWriteErrorText } from './cycleEndText';
import { IbManualDialog } from './IbManualDialog';
import { heldBooks, suggestedRatio } from './ibManualFigures';
import { IbSplitDialog } from './IbSplitDialog';
import { useConfirmAction } from './useConfirmAction';
import { useCycleEndAccept } from './useCycleEndAccept';

type Open = 'split' | 'manual' | 'none' | null;

const BANNER = 'space-y-3 rounded-lg border border-warning/40 bg-warning/10 p-4';

/** Keyed on the split's day: what was refused or said about one split is not shown over the next. */
export function IbHoldBanner({ hold, dayCancel = null, ...props }: Props) {
  // A voided day's orders; once a new list stands, the orders card names what it replaces.
  const cancel = dayCancel !== null && dayCancel.replacesAt === null ? dayCancel : null;
  if (hold !== null) return <HoldBanner key={hold.effectiveOn} hold={hold} cancel={cancel} {...props} />;
  return <NothingOpen cancel={cancel} {...props} />;
}

/** No open split, and the run still paused by one. On a run that may be older than what was done, only the orders are left. */
function NothingOpen({ run, cancel, stale = false, onResume }: Omit<Props, 'hold' | 'dayCancel'> & { cancel: IbDayCancelDto | null }) {
  const named = cancel !== null && (cancel.unreadable || cancel.orders.length > 0);
  if (!bannerOwnsResume(run, null) || (stale && !named)) return null;
  return (
    <div data-testid="ibHoldBanner" className={BANNER}>
      {!stale && (
        <h2 className="text-sm font-semibold text-warning">
          <SplitPauseLine split={null} pauseCause={causeOf(run)} />
        </h2>
      )}
      <CancelOrders list={cancel} />
      {!stale && <SplitResume testId="ibHoldResume" onResume={async () => onResume?.()} />}
    </div>
  );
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
  dayCancel?: IbDayCancelDto | null;
  /** `plan.assumedSplits`: the card below the banner. */
  assumedSplits?: IbAssumedSplitDto[];
  /** The run is being read again, or that read failed: it may be older than what was just done. Only what stays true is shown. */
  stale?: boolean;
  /** Reads the run again; the banner stays busy until it has resolved. */
  onChanged: () => Promise<void>;
  /** What an answer did, for the page to show: the banner may be gone by then. */
  onNote?: (note: SplitNote) => void;
  onResume?: () => Promise<void>;
}

type HoldProps = Omit<Props, 'hold' | 'dayCancel'> & { hold: OpenSplitDto; cancel: IbDayCancelDto | null };

function HoldBanner({ run, hold, books, today, cancel, assumedSplits = [], stale = false, onChanged, onNote, onResume }: HoldProps) {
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
  const denied = hold.question && hold.found === 'recorded';
  const asked = hold.question && !denied;
  const assumed = assumedSplits.find((s) => s.effectiveOn === hold.effectiveOn);
  // The difference from the split's own figures is fills only while no later split is assumed too.
  const alone = assumed && books && assumed.shares !== books.shares && assumedSplits.every((s) => s.effectiveOn <= hold.effectiveOn) ? assumed : null;
  // A removed split says what to do in its own sentence; without the card below there is nothing to point at.
  const means = assumed !== undefined && hold.found !== 'removed' && books?.shares !== 0;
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

  const refused = (
    <>
      {denied && countRefused && <ErrorNote message={t('splitPause.countRefused')} />}
      {actError !== null && <ErrorNote message={actError} />}
    </>
  );

  // How it was found and what to cancel stay true; what to do next may have been done. A removal's sentence asks him to act.
  if (stale) {
    return (
      <div data-testid="ibHoldBanner" className={BANNER}>
        {hold.found !== 'removed' && (
          <p data-testid="ibHoldText" className="text-sm tabular-nums">
            {foundText(t, hold, run.ticker)}
          </p>
        )}
        <CancelOrders list={cancel} />
        {refused}
      </div>
    );
  }

  return (
    <div data-testid="ibHoldBanner" className={BANNER}>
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
        {!hold.question && books && books.shares === 0 && (
          <p data-testid="ibHoldNoShares" className="text-sm">
            {t('splitPause.noShares')}
          </p>
        )}
        {!hold.question && books && books.shares !== 0 && (
          <>
            <p data-testid="ibHoldCounts" className="text-sm">
              {t('splitPause.countsNow', { shares: books.shares })}
              {hold.found !== 'removed' && ` ${t('splitPause.compare')}`}
            </p>
            {alone && (
              <p data-testid="ibHoldSplitCounts" className="text-sm">
                {t('splitPause.countsSplit', { before: alone.sharesBefore, after: alone.shares })}
              </p>
            )}
          </>
        )}
        {asked && (
          <p data-testid="ibHoldAsk" className="text-sm">
            {t('splitPause.ib.enterOrNone')}
          </p>
        )}
      </div>
      <CancelOrders list={cancel} />
      {refused}
      {hold.question && (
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
        </div>
      )}
      {!hold.question && run.status === 'paused' && (
        <SplitResume testId="ibHoldResume" disabled={busy} text={means ? t('splitPause.ib.resumeMeans') : undefined} onResume={async () => onResume?.()} />
      )}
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
