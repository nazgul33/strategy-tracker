import type { SplitBoardDto } from '../../api.splitcalendar';
import { useT } from '../../i18n';

/** What waits for the owner on Market data: each open decision and a refusal nobody has answered. */
export function waitingCount(board: SplitBoardDto): number {
  return board.decisions.length + (board.refusal && board.refusal.answer === null ? 1 : 0);
}

export function useWaitingText(count: number): string {
  const t = useT();
  return count === 1 ? t('settings.waiting.one') : t('settings.waiting.many', { n: count });
}

export function WaitingBanner({ count }: { count: number }) {
  const t = useT();
  const text = useWaitingText(count);
  if (count === 0) return null;
  return (
    <div data-testid="settings-waiting-banner" role="status" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
      <span>{text}</span>
      <a href="#/settings/market" className="font-medium underline underline-offset-4">{t('settings.waiting.open')}</a>
    </div>
  );
}
