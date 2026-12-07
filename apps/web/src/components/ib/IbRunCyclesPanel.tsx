// Cycles tab of an IB run: the cycles newest first, the running one open with its days (newest first, ten at a time). A day shows what was
// sent and what filled, and opens into the day's log row, its assumption and its booked fills. The shared cycle table does the work.
import type { RunStatus } from '../../api';
import { ibApi } from '../../api.ib';
import type { IbRunCycleDto, IbRunDayDto } from '../../api.ib.cycles.types';
import { errorText } from '../../errortext';
import { centsUsd, costPercentText } from '../../format';
import { useT } from '../../i18n';
import { useAsync } from '../hooks';
import { Badge, EmptyNote, Spinner } from '../ui';
import { VrPanelState } from '../vr/VrPanelState';
import { IbCycleTable } from './cycles/IbCycleTable';
import { laterSplitTexts } from './ibEntryText';
import { runFilledText, runSentText } from './ibCycleText';
import { ppmPercent } from './ibText';
import { IbRunDayDetail } from './IbRunDayDetail';

interface Line extends IbRunCycleDto {
  /** The realized result of an ended cycle; null for the running one. */
  resultCents: number | null;
}

export function IbRunCyclesPanel({ runId, status, onOpenPending }: { runId: number; status: RunStatus; onOpenPending: () => void }) {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => ibApi.listCycles(runId), [runId]);

  const body = () => {
    if (!data) return error ? <VrPanelState error={error} onRetry={() => void reload()} /> : loading ? <Spinner /> : null;
    if (data.length === 0) return <EmptyNote>{t('ib.cyclesEmpty')}</EmptyNote>;
    const cycles: Line[] = data.map((c) => ({ ...c, resultCents: c.ended ? c.realizedCents : null }));
    return (
      <IbCycleTable<Line, IbRunDayDto>
        idPrefix="ibRun"
        cycles={cycles}
        initiallyOpen={cycles.filter((c) => !c.ended).map((c) => c.seq)}
        loadDays={(seq, offset, limit) => ibApi.cycleDays(runId, seq, offset, limit)}
        failureText={(err) => errorText(err, t, 'ibErr')}
        badge={(c) => (c.ended ? null : status === 'closed' ? <Badge tone="neutral">{t('ib.cycles.closed')}</Badge> : <Badge tone="info">{t('ib.cycles.running')}</Badge>)}
        cycleLine={(c) => (
          <>
            {t('ib.sim.cycleLine', {
              surplus: centsUsd(c.surplusCents),
              splits: c.splits,
              volatility: ppmPercent(c.volatilityPpm),
              fee: costPercentText(c.costPpm),
            })}
            {laterSplitTexts(t, c.laterSplits).map((text) => (
              <span key={text} className="block">
                {text}
              </span>
            ))}
          </>
        )}
        day={{
          filledText: (day) => runFilledText(t, day),
          sentText: (day) => runSentText(t, day),
          renderDetail: (day) => (
            <IbRunDayDetail runId={runId} seq={day.cycleSeq} date={day.date} early={day.filled.early} onOpenPending={onOpenPending} />
          ),
        }}
      />
    );
  };

  return (
    <div data-testid="ibRunCyclesPanel" data-run-id={runId}>
      {body()}
    </div>
  );
}
