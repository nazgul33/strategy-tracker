import type { PriceBarTickerDto } from '../api.pricebars';
import { nyDate } from '../format';
import { useT } from '../i18n';
import { factorText } from '../pricebarhold';
import { Td } from './ui';

const LINE = 'mt-1 text-xs text-muted-foreground';

/**
 * The state cell of a ticker: the state, why a ticker that is behind, failing or has no candle is so, and for a held one what it waits for
 * (the decision list has the button that starts it again) and the hold's figures, then, for any state, the day the ticker's candles
 * are removed when it is idle and the owner was told.
 */
export function PriceBarStateCell({ row }: { row: PriceBarTickerDto }) {
  const t = useT();
  const why = !row.why || (row.state !== 'behind' && row.state !== 'no-candles' && row.state !== 'failing')
    ? null
    : row.why === 'nothing-new' && row.state === 'no-candles' ? 'nothing-usable' : row.why;
  const hold = row.state === 'terms-changed' ? row.hold ?? null : null;
  const figures = hold !== null && hold.compared !== null && hold.differed !== null && hold.factorPpm !== null
    ? { compared: hold.compared, differed: hold.differed, factorPpm: hold.factorPpm }
    : null;
  const state = row.state === 'terms-changed' && row.explanation ? `terms-changed-${row.explanation}` : row.state;
  return (
    <Td className="min-w-[14rem]">
      {t(`settings.bars.state.${state}`)}
      {why !== null && <p data-bars-why className={LINE}>{t(`settings.bars.why.${why}`)}</p>}
      {hold !== null && (
        <p data-bars-hold className={LINE}>
          {figures === null
            ? t('settings.bars.holdOld', { date: nyDate(hold.since) })
            : t('settings.bars.hold', { date: nyDate(hold.since), differed: figures.differed, compared: figures.compared, factor: factorText(figures.factorPpm) })}
        </p>
      )}
      {row.removeOn && <p data-bars-remove-on className={LINE}>{t('settings.bars.removeOn', { date: row.removeOn })}</p>}
    </Td>
  );
}
