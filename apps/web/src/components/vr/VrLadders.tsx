// The buy instruction, a waiting note, or the two ladder tables of the current cycle (none while a split is open or keeps the run paused).
import type { VrRunDetailDto, VrRungDto } from '../../api.vr.types';
import { centsUsd, isoDate, priceUsd } from '../../format';
import { useT } from '../../i18n';
import { causeOf, SplitPauseLine } from '../SplitPauseLine';
import { bannerOwnsResume } from '../SplitPauseParts';
import { EmptyNote, TableWrap, Td, Th } from '../ui';
import { readPriceUsd } from '../pending/pendingText';

function LadderSide({ testId, title, rungs, total }: { testId: string; title: string; rungs: VrRungDto[]; total: number }) {
  const t = useT();
  return (
    <section data-testid={testId}>
      <h3 className="mb-2 text-sm font-semibold">
        {title} · {t('vr.rungsLeft', { left: rungs.length, total })}
      </h3>
      {rungs.length === 0 ? (
        <EmptyNote>{t('vr.ladderEmpty')}</EmptyNote>
      ) : (
        <TableWrap>
          <thead>
            <tr>
              <Th className="text-right">{t('vr.colShares')}</Th>
              <Th className="text-right">{t('fillColPrice')}</Th>
            </tr>
          </thead>
          <tbody>
            {rungs.map((r, i) => (
              <tr key={i}>
                <Td className="text-right tabular-nums">{r.shares}</Td>
                <Td className="text-right tabular-nums">{priceUsd(r.price)}</Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
    </section>
  );
}

/** A split is open, or one paused the run and none is open any more: no order of the run is live. */
export const onSplit = (detail: Pick<VrRunDetailDto, 'run' | 'splitHold'>): boolean =>
  Boolean(detail.splitHold) || bannerOwnsResume(detail.run, detail.splitHold);

/** `listed`: the split banner above shows the orders to cancel, so it can be named as listing the rungs. */
export function VrLadders({ detail, listed }: { detail: VrRunDetailDto; listed: boolean }) {
  const t = useT();
  const { buyInstruction, lastClose, books, cycle, ladder } = detail;

  if (detail.run.status === 'closed') {
    return (
      <p data-testid="vrClosedNoOrders" className="text-sm text-muted-foreground">
        {t('vr.closedNoOrders')}
      </p>
    );
  }
  // then no order is named: the rungs are not live, and a close in the old terms gives a wrong count to buy
  if (onSplit(detail)) {
    const split = detail.splitHold ?? null;
    return (
      <div data-testid="vrLadderOnSplit" className="text-sm text-muted-foreground">
        {split?.question && listed ? t('vr.ladderOnSplit') : <SplitPauseLine split={split} pauseCause={causeOf(detail.run)} />}
      </div>
    );
  }
  if (buyInstruction !== null && lastClose !== null) {
    return (
      <p data-testid="vrBuyInstruction" className="text-sm">
        {t(buyInstruction.shares > 0 ? 'vr.buyInstruction' : 'vr.buyInstructionSmall', {
          shares: buyInstruction.shares,
          amount: centsUsd(buyInstruction.targetCents),
          close: readPriceUsd(lastClose.close),
          date: isoDate(lastClose.date),
        })}
      </p>
    );
  }
  if (books.shares === 0) {
    return (
      <p data-testid="vrBuyPending" className="text-sm text-muted-foreground">
        {t('vr.buyInstructionPending')}
      </p>
    );
  }
  if (cycle === null || cycle.openShares === 0) {
    return (
      <p data-testid="vrLadderNextCycle" className="text-sm text-muted-foreground">
        {t('vr.ladderNextCycle')}
      </p>
    );
  }
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <LadderSide testId="vrBuyLadder" title={t('vr.buyLadder')} rungs={ladder.buy} total={ladder.buyTotal} />
      <LadderSide testId="vrSellLadder" title={t('vr.sellLadder')} rungs={ladder.sell} total={ladder.sellTotal} />
    </div>
  );
}
