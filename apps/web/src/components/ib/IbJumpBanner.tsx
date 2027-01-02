// A run a price jump blocks and nothing paused (`plan.blocked` `split-jump` with no open split): why no orders go out today, and the two
// answers, "No split" in one press or the split dialog filled in with the jump's day and ratio. In the same place, for a price that does not fit a
// split the run counts (`price-old-terms`): the reason alone, with no button (the split's own card has "No split").
import { useEffect } from 'react';

import { ibApi } from '../../api.ib';
import type { IbPlanDto } from '../../api.ib.types';
import type { OpenSplitDto, TodayAnswerDto } from '../../api.splitpause.types';
import { isoDate, priceUsd } from '../../format';
import { useT } from '../../i18n';
import type { SplitNote } from '../TodayAnswerNote';
import { Button, ErrorNote } from '../ui';
import { ibWriteErrorText } from './cycleEndText';
import { IbSplitDialog } from './IbSplitDialog';
import { useConfirmAction } from './useConfirmAction';
import { useCycleEndAccept } from './useCycleEndAccept';

interface IbJumpBannerProps {
  runId: number;
  plan: IbPlanDto;
  /** The run's open split: its own banner offers the answers, so this one stays away. */
  hold: OpenSplitDto | null;
  today: string;
  /** While a later pass asks again for a price that blocks, the last one's time. */
  askAgainUntil?: string;
  /** Reads the run again; the banner stays busy until it has resolved. */
  onChanged: () => Promise<void>;
  onNote?: (note: SplitNote) => void;
}

export function IbJumpBanner({ runId, plan, hold, today, askAgainUntil, onChanged, onNote }: IbJumpBannerProps) {
  const t = useT();
  const { open, ask, busy, error, done, run } = useConfirmAction<'split'>(onChanged, (err) => ibWriteErrorText(err, t));
  const { withAccept, dialog } = useCycleEndAccept();
  const block = hold === null && plan.blocked === 'split-jump' && plan.splitBlock?.kind === 'jump' ? plan.splitBlock : null;
  const day = block?.effectiveOn;
  // A jump that appears (again) starts without the words of an older press.
  useEffect(() => {
    if (day !== undefined) ask(null);
  }, [day]);

  const noteToday = (answer: TodayAnswerDto | undefined) => {
    if (answer !== undefined) onNote?.({ today: answer });
  };

  const noSplit = (effectiveOn: string) =>
    run(async () => {
      const added = await withAccept((acceptCycleEnd) => ibApi.addCorrection(runId, { kind: 'none', effectiveOn }, { acceptCycleEnd }));
      // Cancelled at the warning: nothing was written.
      if (added === null) return false;
      noteToday(added.today);
      return true;
    });

  const old = hold === null && plan.blocked === 'price-old-terms' && plan.splitBlock?.kind === 'price-old-terms' ? plan.splitBlock : null;
  if (old !== null) {
    return (
      <div data-testid="ibOldPriceBanner" className="rounded-lg border border-warning/40 bg-warning/10 p-4">
        <p data-testid="ibOldPriceText" className="text-sm tabular-nums">
          {t('ib.oldPrice.text', {
            date: isoDate(today), before: priceUsd(old.lastClose), after: priceUsd(old.price),
            next: askAgainUntil === undefined ? t('ib.oldPrice.noMore') : t('ib.oldPrice.again', { until: askAgainUntil }),
          })}
        </p>
      </div>
    );
  }

  // A refusal outlives the banner, so that the owner still reads why it went.
  if (block === null || day === undefined) return error === null ? null : <ErrorNote message={error} />;

  return (
    <div data-testid="ibJumpBanner" className="space-y-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
      <p data-testid="ibJumpText" className="text-sm tabular-nums">
        {t('ib.jump.text', { date: isoDate(today), before: priceUsd(block.lastClose), after: priceUsd(block.price) })}
      </p>
      {error !== null && <ErrorNote message={error} />}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy} onClick={() => ask('split')}>
          {t('ib.hold.enterSplit')}
        </Button>
        <Button disabled={busy} onClick={() => void noSplit(day)}>
          {t('ib.hold.noSplit')}
        </Button>
      </div>
      {open === 'split' && (
        <IbSplitDialog
          runId={runId}
          hold={null}
          today={today}
          initial={{ effectiveOn: day, ratioNum: block.ratioNum, ratioDen: block.ratioDen }}
          onClose={() => ask(null)}
          onDone={(answer) => {
            noteToday(answer);
            return done();
          }}
        />
      )}
      {dialog}
    </div>
  );
}
