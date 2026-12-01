import { priceBarsApi } from '../api.pricebars';
import { isoDateTime } from '../format';
import { useT } from '../i18n';
import { useAsync } from './hooks';
import { EmptyNote, ErrorNote, TableWrap, Td, Th } from './ui';

/** What is stored of each collected ticker's candles. Loads on mount and again whenever `refresh` changes. */
export function PriceBarsStatus({ refresh = 0 }: { refresh?: number }) {
  const t = useT();
  const { data, error } = useAsync(() => priceBarsApi.status(), [refresh]);

  if (error) return <ErrorNote message={error} />;
  if (!data) return null;
  if (data.tickers.length === 0) return <EmptyNote>{t('settings.bars.empty')}</EmptyNote>;
  return (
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
            <Td className="whitespace-nowrap tabular-nums text-muted-foreground">{isoDateTime(row.oldest30m)}</Td>
            <Td className="whitespace-nowrap tabular-nums text-muted-foreground">{isoDateTime(row.newest30m)}</Td>
            <Td>{t(`settings.bars.state.${row.state}`)}</Td>
          </tr>
        ))}
      </tbody>
    </TableWrap>
  );
}
