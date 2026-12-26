import type { RunDetailDto } from '../../api';
import { centsUsd, gapText, percent, signedCentsUsd } from '../../format';
import { useT } from '../../i18n';
import { pnlBadgeTone, toneFor } from '../../viewmodels';
import { Card, Stat } from '../ui';

export function MrRunStats({ run }: { run: RunDetailDto }) {
  const t = useT();
  const pv = run.progressView;
  return (
    <Card>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label={t('statHeld')} value={pv.heldCount} />
        <Stat label={t('statCash')} value={centsUsd(pv.cashCents)} />
        <Stat label={t('statExposure')} value={centsUsd(pv.exposureCents)} />
        <Stat label={t('statRealized')} value={signedCentsUsd(pv.realizedCents)} tone={pnlBadgeTone(toneFor(pv.realizedCents))} />
        <Stat label={t('statWinRate')} value={percent(pv.winRate)} />
        <Stat label={t('runDetail.buyGap')} value={gapText(run.buyGapPpm / 10_000, t)} />
        <Stat label={t('runDetail.sellGap')} value={gapText(run.sellGapPpm / 10_000, t)} />
        <Stat label={t('runDetail.cutLoss')} value={gapText(run.cutLossPpm / 10_000, t)} />
      </div>
    </Card>
  );
}
