import type { HeldBucketDto } from '../../api';
import { priceUsd } from '../../format';
import { useT } from '../../i18n';
import { Select } from '../ui';

// Which bucket a fill is booked to (a sell closes it, a buy is added to it). value '' = Automatic, otherwise the bucket's
// stored 0-based index as text (what gets posted as bucketIdx). The label shows
// index + 1, the number the bucket board and the fill/order tables show. A choice
// that is no longer held stays listed (and is sent), so the server's
// bucket-not-held answer explains it instead of the choice vanishing.
// Each option also says what identifies the bucket, as far as `held` carries it: its buy price and date,
// and for a sell the fill day's target and stop and whether the screenshot's order is this bucket's.
// For a buy `held` is the buckets that can take more, and `empty` the indexes of the empty buckets a buy can start,
// listed after them as "Start bucket N".
export function BucketSelect({
  value,
  held,
  empty = [],
  side,
  onChange,
  invalid,
  'aria-label': ariaLabel,
  'aria-describedby': describedBy,
  'data-testid': testId,
}: {
  value: string;
  held: HeldBucketDto[];
  empty?: number[];
  side: 'buy' | 'sell';
  onChange: (value: string) => void;
  invalid?: boolean;
  'aria-label': string;
  'aria-describedby'?: string;
  'data-testid'?: string;
}) {
  const t = useT();
  const stale =
    value !== '' && !held.some((b) => String(b.index) === value) && !(side === 'buy' && empty.includes(Number(value)));
  const optionText = (b: HeldBucketDto): string => {
    const head =
      side === 'buy'
        ? t('bucketAddTo', { n: b.index + 1, shares: b.shares })
        : `${t('bucketLabel', { n: b.index + 1 })} · ${t('bucketShares', { shares: b.shares })}`;
    const bought = !b.buyPrice
      ? null
      : b.boughtOn
        ? t('bucketBoughtOn', { price: priceUsd(b.buyPrice), date: b.boughtOn })
        : t('bucketBuyPrice', { price: priceUsd(b.buyPrice) });
    const parts = [
      head,
      bought,
      side === 'sell' && b.target ? t('bucketSellTarget', { price: priceUsd(b.target) }) : null,
      side === 'sell' && b.stop ? t('bucketStopPrice', { price: priceUsd(b.stop) }) : null,
      side === 'sell' && b.matchesOrder ? t('bucketMatchesOrder') : null,
    ];
    return parts.filter((p) => p !== null).join(' · ');
  };
  return (
    <Select
      aria-label={ariaLabel}
      aria-describedby={describedBy}
      className={invalid ? 'border-warning' : undefined}
      data-testid={testId}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{t('fillBucketAuto')}</option>
      {held.map((b) => (
        <option key={b.index} value={String(b.index)}>
          {optionText(b)}
        </option>
      ))}
      {side === 'buy' &&
        empty.map((index) => (
          <option key={`empty-${index}`} value={String(index)}>
            {t('bucketStart', { n: index + 1 })}
          </option>
        ))}
      {stale && <option value={value}>{t('bucketLabel', { n: Number(value) + 1 })}</option>}
    </Select>
  );
}
