import { useState } from 'react';
import { priceBarsApi } from '../api.pricebars';
import { nyDateTime } from '../format';
import { useT } from '../i18n';
import { useAsync } from './hooks';
import { PriceBarRestartDialog, PriceBarStateCell } from './PriceBarHold';
import { EmptyNote, ErrorNote, SectionTitle, TableWrap, Td, Th } from './ui';

/**
 * What is stored of each collected ticker's candles, with times in New York time. Loads on mount and again whenever `refresh`
 * changes, and after a held ticker is started again from its row.
 */
export function PriceBarsStatus({ refresh = 0 }: { refresh?: number }) {
  const t = useT();
  const { data, error, reload } = useAsync(() => priceBarsApi.status(), [refresh]);
  const [restarting, setRestarting] = useState<string | null>(null);

  const title = <SectionTitle>{t('settings.bars.title')}</SectionTitle>;
  if (error) return <>{title}<ErrorNote message={error} /></>;
  if (!data) return title;
  const note = <p data-bars-note className="mt-2 text-xs text-muted-foreground">{t('settings.bars.note')}</p>;
  if (data.tickers.length === 0) return <>{title}<EmptyNote>{t('settings.bars.empty')}</EmptyNote>{note}</>;
  return (
    <>
      {title}
      <TableWrap>
        <thead>
          <tr>
            <Th>{t('settings.bars.colTicker')}</Th>
            <Th>{t('settings.bars.colSource')}</Th>
            <Th className="text-right">{t('settings.bars.col30m')}</Th>
            <Th className="text-right">{t('settings.bars.col1h')}</Th>
            <Th>{t('settings.bars.colOldest')}</Th>
            <Th>{t('settings.bars.colNewest')}</Th>
            <Th>{t('settings.bars.colState')}</Th>
          </tr>
        </thead>
        <tbody>
          {data.tickers.map((row) => (
            <tr key={row.ticker} data-testid={`bars-${row.ticker}`}>
              <Td className="font-mono">{row.ticker}</Td>
              <Td>{t(`settings.bars.source.${row.source}`)}</Td>
              <Td className="text-right tabular-nums">{row.count30m}</Td>
              <Td className="text-right tabular-nums">{row.count1h}</Td>
              <Td className="whitespace-nowrap tabular-nums text-muted-foreground">{nyDateTime(row.oldest30m)}</Td>
              <Td className="whitespace-nowrap tabular-nums text-muted-foreground">{nyDateTime(row.newest30m)}</Td>
              <PriceBarStateCell row={row} onRestart={setRestarting} />
            </tr>
          ))}
        </tbody>
      </TableWrap>
      {note}
      {restarting !== null && (
        <PriceBarRestartDialog ticker={restarting} onClose={() => setRestarting(null)} onDone={() => void reload()} />
      )}
    </>
  );
}
