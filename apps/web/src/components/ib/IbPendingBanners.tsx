import { useT } from '../../i18n';
import { Button } from '../ui';
import { countText } from './ibAssumedText';

// The two warning banners above the summary: days that run on assumed fills, and screenshot fills that wait to be confirmed.
export function IbPendingBanners({
  pendingCount,
  waitingCount,
  onOpenPending,
}: {
  pendingCount: number;
  waitingCount: number;
  onOpenPending: () => void;
}) {
  const t = useT();
  return (
    <>
      {pendingCount > 0 && (
        <div data-testid="ibAssumedBanner" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
          <p className="text-sm">{countText(t, 'ib.assumed.banner', pendingCount)}</p>
          <Button onClick={onOpenPending}>{t('ib.assumed.bannerOpen')}</Button>
        </div>
      )}

      {waitingCount > 0 && (
        <div data-testid="ibWaitingBanner" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
          <p className="text-sm">{countText(t, 'ib.waiting.banner', waitingCount)}</p>
          <Button onClick={onOpenPending}>{t('ib.assumed.bannerOpen')}</Button>
        </div>
      )}
    </>
  );
}
