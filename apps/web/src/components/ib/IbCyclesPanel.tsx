// Cycles tab of an IB run: one row per cycle, newest first as the server sends them. A cycle that a split followed says so
// under its row.
import { ibApi } from '../../api.ib';
import type { IbCycleDto } from '../../api.ib.types';
import { centsUsd, costPercentText, isoDate, signedCentsUsd } from '../../format';
import { useT } from '../../i18n';
import { useAsync } from '../hooks';
import { EmptyNote, Spinner, TableWrap, Td, Th } from '../ui';
import { VrPanelState } from '../vr/VrPanelState';
import { laterSplitTexts } from './ibEntryText';
import { ppmPercent } from './ibText';

export interface IbCyclesPanelProps {
  runId: number;
  costPpm: number;
  today: string;
  onChanged: () => void;
}

const NUM = 'text-right tabular-nums';
const COLUMNS = 10;

/** The result of a cycle that has ended, toned by its sign; the current cycle has none to show yet. */
function Realized({ cycle }: { cycle: IbCycleDto }) {
  if (!cycle.ended) return <Td className={NUM}>—</Td>;
  const tone = cycle.realizedCents > 0 ? 'text-positive' : cycle.realizedCents < 0 ? 'text-destructive' : '';
  return <Td className={`${NUM} ${tone}`}>{signedCentsUsd(cycle.realizedCents)}</Td>;
}

export function IbCyclesPanel({ runId }: IbCyclesPanelProps) {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => ibApi.listCycles(runId), [runId]);
  const cycles = data ?? [];
  const body = () => {
    if (loading) return <Spinner />;
    if (error) return <VrPanelState error={error} onRetry={() => void reload()} />;
    if (cycles.length === 0) return <EmptyNote>{t('ib.cyclesEmpty')}</EmptyNote>;
    return (
      <TableWrap>
        <thead>
          <tr>
            <Th className="text-right">{t('ib.colCycle')}</Th>
            <Th>{t('ib.colStart')}</Th>
            <Th>{t('ib.colEnd')}</Th>
            <Th className="text-right">{t('ib.statPool')}</Th>
            <Th className="text-right">{t('ib.statSurplus')}</Th>
            <Th className="text-right">{t('ib.colSplits')}</Th>
            <Th className="text-right">{t('ib.colVolatility')}</Th>
            <Th className="text-right">{t('ib.colFeeRate')}</Th>
            <Th className="text-right">{t('ib.colFees')}</Th>
            <Th className="text-right">{t('ib.colRealized')}</Th>
          </tr>
        </thead>
        <tbody>
          {cycles.flatMap((c) => {
            const row = (
              <tr key={c.id}>
                <Td className={NUM}>{c.seq}</Td>
                <Td className="whitespace-nowrap tabular-nums">{isoDate(c.startDate)}</Td>
                <Td className="whitespace-nowrap tabular-nums">{c.endDate === null ? '—' : isoDate(c.endDate)}</Td>
                <Td className={NUM}>{centsUsd(c.poolCents)}</Td>
                <Td className={NUM}>{centsUsd(c.surplusCents)}</Td>
                <Td className={NUM}>{c.splits}</Td>
                <Td className={NUM}>{`${ppmPercent(c.volatilityPpm)}%`}</Td>
                <Td className={NUM}>{costPercentText(c.costPpm)}</Td>
                <Td className={NUM}>{centsUsd(c.feesCents)}</Td>
                <Realized cycle={c} />
              </tr>
            );
            const remarks = laterSplitTexts(t, c.laterSplits);
            if (remarks.length === 0) return [row];
            return [
              row,
              <tr key={`${c.id}-later`} data-testid={`ibCycleLaterSplits-${c.id}`}>
                <Td colSpan={COLUMNS} className="space-y-1 text-muted-foreground">
                  {remarks.map((text) => (
                    <p key={text}>{text}</p>
                  ))}
                </Td>
              </tr>,
            ];
          })}
        </tbody>
      </TableWrap>
    );
  };
  return (
    <div data-testid="ibCyclesPanel" data-run-id={runId}>
      {body()}
    </div>
  );
}
