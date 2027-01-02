import type { RunDto } from '../api';
import { RunStatusCell } from '../components/RunStatusCell';
import { TableWrap, Td, Th } from '../components/ui';
import { useStamp } from '../displayZone';
import { centsUsd, costPercentText } from '../format';
import { useT } from '../i18n';
import { mrRunHash } from '../routes';

export function MrRunsTable({
  runs,
  selected,
  allVisibleSelected,
  onToggleAll,
  onToggleRow,
}: {
  runs: RunDto[];
  selected: Set<number>;
  allVisibleSelected: boolean;
  onToggleAll: () => void;
  onToggleRow: (id: number) => void;
}) {
  const t = useT();
  const stamp = useStamp();
  return (
    <TableWrap>
      <thead>
        <tr>
          <Th>
            <input
              type="checkbox"
              aria-label={t('bulkSelectAll')}
              checked={allVisibleSelected}
              onChange={() => onToggleAll()}
              className="h-3.5 w-3.5 accent-primary"
            />
          </Th>
          <Th>{t('runColId')}</Th>
          <Th>{t('runColTicker')}</Th>
          <Th>{t('runColStrategy')}</Th>
          <Th className="text-right">{t('runColPool')}</Th>
          <Th>{t('runColStatus')}</Th>
          <Th>{t('runColStarted')}</Th>
        </tr>
      </thead>
      <tbody>
        {runs.map((r) => (
          <tr key={r.id} className="hover:bg-muted/50">
            <Td>
              <input
                type="checkbox"
                aria-label={r.name}
                checked={selected.has(r.id)}
                onChange={() => onToggleRow(r.id)}
                className="h-3.5 w-3.5 accent-primary"
              />
            </Td>
            <Td className="tabular-nums text-muted-foreground">{r.id}</Td>
            <Td>
              <a href={mrRunHash(r.id)} className="font-medium text-primary hover:underline">
                {r.name}
              </a>
              <div className="font-mono text-[11px] text-muted-foreground">{r.ticker}</div>
            </Td>
            <Td className="text-muted-foreground">
              {r.strategyKey === 'mean-reversion' ? t('runStrategyMr') : r.strategyKey}
            </Td>
            <Td className="text-right tabular-nums">
              {centsUsd(r.poolCents)}
              <div className="text-[11px] text-muted-foreground">{costPercentText(r.costPpm)}</div>
            </Td>
            <Td><RunStatusCell id={r.id} status={r.status} splitHold={r.splitHold} pauseCause={r.pauseCause} /></Td>
            <Td className="whitespace-nowrap tabular-nums text-muted-foreground">{stamp(r.createdAt)}</Td>
          </tr>
        ))}
      </tbody>
    </TableWrap>
  );
}
