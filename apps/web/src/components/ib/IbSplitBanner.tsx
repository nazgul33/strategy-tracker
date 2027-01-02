// Shown while a recorded split is assumed in a run's figures: per split, what is assumed and the ways to answer it.
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { ibApi } from '../../api.ib';
import type { IbAccept, IbAssumedSplitDto, IbSplitBlockDto } from '../../api.ib.types';
import type { OpenSplitDto, TodayAnswerDto } from '../../api.splitpause.types';
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import type { SplitNote } from '../TodayAnswerNote';
import { Button, ErrorNote, Modal } from '../ui';
import { ibWriteErrorText } from './cycleEndText';
import { IbManualDialog } from './IbManualDialog';
import { booksBefore, knownRatio } from './ibManualFigures';
import { assumedSplitText } from './ibEntryText';
import { useConfirmAction } from './useConfirmAction';
import { useCycleEndAccept } from './useCycleEndAccept';

type Open = { kind: 'manual' | 'none' | 'remove'; date: string } | null;

interface IbSplitBannerProps {
  runId: number;
  splits: IbAssumedSplitDto[];
  /** `plan.splitBlock`: a `books` block names the assumed split that leaves the books below zero. */
  block?: IbSplitBlockDto | null;
  today: string;
  /** The run's newest close, read through the splits (the new terms of the newest assumed split): it prices the cash of that split's fraction. */
  lastClose?: string | null;
  /** A closed run's record takes no removal of an owner's split. */
  closed?: boolean;
  /** The run is being read again, or that read failed: the splits may be answered, so only a refusal's words are shown. */
  stale?: boolean;
  /** The run is paused and the banner above owns Resume: no primary button here. */
  paused?: boolean;
  /** The banner above shows that Resume; `answersDay`: the split whose "Split as assumed" resumes the run as well. */
  resumeAbove?: { answersDay: string | null } | null;
  /** Reads the run again; the banner stays busy until it has resolved. */
  onChanged: () => Promise<void>;
  /** What an answer that resumed the run did about today's orders. */
  onNote?: (note: SplitNote) => void;
}

/** Nothing without a split. The state lives below, so a refusal shown for one split is gone once nothing is assumed. */
export function IbSplitBanner(props: IbSplitBannerProps) {
  return props.splits.length === 0 ? null : <AssumedSplits {...props} />;
}

function AssumedSplits(props: IbSplitBannerProps) {
  const { runId, splits, block = null, today, lastClose = null, closed = false, stale = false, paused = false, resumeAbove = null, onChanged, onNote } = props;
  const t = useT();
  // A button's name with its split's date, so that two splits' buttons differ for a screen reader.
  const named = (label: string, date: string) => t('ib.splitAssumed.named', { label, date });
  const { open, ask: show, busy, error, done, run } = useConfirmAction<NonNullable<Open>>(onChanged, (err) => ibWriteErrorText(err, t));
  const { withAccept, dialog } = useCycleEndAccept();
  // The split the last send was for: a refusal with no question open shows under that split.
  const [sentFor, setSentFor] = useState<string | null>(null);

  // Cancelled at the warning (`null`): nothing was written.
  const send = (request: (accept: IbAccept) => Promise<unknown>, date: string | null = null) => {
    setSentFor(date);
    return run(async () => {
      const sent = await withAccept((acceptCycleEnd) => request({ acceptCycleEnd }));
      if (sent === null) return false;
      const { today: answer, paused } = (sent ?? {}) as { today?: TodayAnswerDto; paused?: OpenSplitDto };
      if (answer !== undefined) onNote?.({ today: answer });
      // A removal with the split still standing for the run: the run is paused on it, and the open-split banner asks.
      if (paused !== undefined) {
        // A jump is a price move, which no calendar lists.
        const key = paused.found === 'jump' ? 'splitPause.ib.stillJump' : 'splitPause.ib.stillOnCalendar';
        onNote?.({ key, params: { date: isoDate(paused.effectiveOn) }, openOn: paused.effectiveOn });
      }
      return true;
    });
  };

  const oldestFirst = [...splits].sort((a, b) => a.effectiveOn.localeCompare(b.effectiveOn));
  const fixing = open?.kind === 'manual' ? oldestFirst.find((s) => s.effectiveOn === open.date) : undefined;
  const newest = oldestFirst.at(-1);
  const fixingNewest = fixing !== undefined && fixing === newest;

  // The close is in the new terms of the fixed split only when no split of the run is answered after it: an answered one is in the corrections, not in `splits`.
  const [answeredAfter, setAnsweredAfter] = useState<{ date: string; later: boolean } | null>(null);
  const fixingDate = fixing?.effectiveOn;
  useEffect(() => {
    if (!fixingNewest || fixingDate === undefined) return;
    let live = true;
    const settle = (later: boolean) => live && setAnsweredAfter({ date: fixingDate, later });
    ibApi.listCorrections(runId).then(
      (list) => settle(list.some((c) => (c.kind === 'split' || c.kind === 'manual') && c.effectiveOn > fixingDate)),
      () => settle(true),
    );
    return () => {
      live = false;
      setAnsweredAfter(null);
    };
  }, [runId, fixingNewest, fixingDate]);
  const closeKnown = !fixingNewest || answeredAfter?.date === fixingDate;

  // The two answers that are asked about first.
  const question = (): { title: string; text: string; request: (accept: IbAccept) => Promise<unknown> } | null => {
    if (open?.kind === 'none') {
      const request = (accept: IbAccept) => ibApi.addCorrection(runId, { kind: 'none', effectiveOn: open.date }, accept);
      return { title: 'ib.hold.noSplit', text: 'ib.splitAssumed.noSplitConfirm', request };
    }
    if (open?.kind === 'remove') {
      return { title: 'ib.splitAssumed.remove', text: 'ib.splitAssumed.removeConfirm', request: (accept) => ibApi.removeSplit(runId, open.date, accept) };
    }
    return null;
  };
  const asked = question();

  const frame = (children: ReactNode) => (
    <div data-testid="ibSplitBanner" className="space-y-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
      {children}
    </div>
  );
  // With a dialog open the card stays behind it, so that what is typed there is not lost.
  if (stale && open === null) return error === null ? null : frame(<ErrorNote message={error} />);

  return frame(
    <>
      <h2 className="text-sm font-semibold text-warning">{t('ib.splitAssumed.title')}</h2>
      {open === null && error !== null && !oldestFirst.some((s) => s.effectiveOn === sentFor) && <ErrorNote message={error} />}
      {oldestFirst.map((s) => {
        // Answering the split as assumed would leave the books below zero: only the two answers that change the books are offered.
        const breaks = block?.kind === 'books' && block.effectiveOn === s.effectiveOn;
        return (
          <div key={s.effectiveOn} data-testid={`ibSplitBlock-${s.effectiveOn}`} className="space-y-2">
            {breaks && (
              <p data-testid={`ibSplitBreaks-${s.effectiveOn}`} className="text-sm text-warning">
                {t('ib.splitAssumed.breaks')}
              </p>
            )}
            <p data-testid={`ibSplitText-${s.effectiveOn}`} className="text-sm tabular-nums">
              {assumedSplitText(t, s)}
            </p>
            {resumeAbove !== null && (
              <p data-testid={`ibSplitPaused-${s.effectiveOn}`} className="text-sm">
                {/* a second assumed split stays open after the first answer, and the run with it */}
                {t(!breaks && splits.length === 1 && resumeAbove.answersDay === s.effectiveOn ? 'ib.splitAssumed.whilePaused' : 'ib.splitAssumed.whilePausedOnly')}
              </p>
            )}
            {open === null && error !== null && sentFor === s.effectiveOn && <ErrorNote message={error} />}
            <div className="flex flex-wrap gap-2">
              {!breaks && (
                <Button
                  variant={paused ? 'secondary' : 'primary'}
                  data-testid={`ibSplitAsAssumed-${s.effectiveOn}`}
                  aria-label={named(t('ib.splitAssumed.confirm'), s.effectiveOn)}
                  disabled={busy}
                  onClick={() => void send((accept) => ibApi.addCorrection(runId, { kind: 'split', effectiveOn: s.effectiveOn }, accept), s.effectiveOn)}
                >
                  {t('ib.splitAssumed.confirm')}
                </Button>
              )}
              <Button data-testid={`ibSplitFix-${s.effectiveOn}`} aria-label={named(t('ib.hold.fixShares'), s.effectiveOn)} disabled={busy} onClick={() => show({ kind: 'manual', date: s.effectiveOn })}>
                {t('ib.hold.fixShares')}
              </Button>
              <Button data-testid={`ibSplitNo-${s.effectiveOn}`} aria-label={named(t('ib.hold.noSplit'), s.effectiveOn)} disabled={busy} onClick={() => show({ kind: 'none', date: s.effectiveOn })}>
                {t('ib.hold.noSplit')}
              </Button>
              {s.source === 'owner' && !closed && (
                <Button data-testid={`ibSplitRemove-${s.effectiveOn}`} aria-label={named(t('ib.splitAssumed.remove'), s.effectiveOn)} disabled={busy} onClick={() => show({ kind: 'remove', date: s.effectiveOn })}>
                  {t('ib.splitAssumed.remove')}
                </Button>
              )}
            </div>
          </div>
        );
      })}
      {fixing !== undefined && closeKnown && (
        <IbManualDialog
          runId={runId}
          hold={null}
          today={today}
          fixedDate={fixing.effectiveOn}
          ratio={knownRatio(fixing.ratioNum, fixing.ratioDen)}
          booksBefore={booksBefore(fixing.sharesBefore, fixing.avgBefore, fixingNewest && answeredAfter?.later === false && lastClose !== null ? { price: lastClose, terms: 'new' } : null)}
          onClose={() => show(null)}
          onDone={(answer) => {
            if (answer !== undefined) onNote?.({ today: answer });
            return done();
          }}
        />
      )}
      {asked !== null && (
        <Modal title={t(asked.title)} onClose={() => show(null)} closeOnEscape={false} dismissible={!busy}>
          <div className="space-y-3">
            {error !== null && <ErrorNote message={error} />}
            <p className="text-sm">{t(asked.text)}</p>
            <div className="flex justify-end gap-2">
              <Button disabled={busy} onClick={() => show(null)}>
                {t('cancel')}
              </Button>
              <Button variant="primary" busy={busy} onClick={() => void send(asked.request)}>
                {t('confirm')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {dialog}
    </>,
  );
}
