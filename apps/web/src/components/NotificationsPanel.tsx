// The notices tab of every strategy's run page, and the load error its tab panels share.
import { api } from '../api';
import { useAsync } from './hooks';
import { NoticeList } from './NoticeList';
import { Button, ErrorNote, Spinner } from './ui';
import { useT } from '../i18n';

export function PanelState({ error, onRetry }: { error: string; onRetry: () => void }) {
  const t = useT();
  return (
    <div className="flex items-center gap-3">
      <ErrorNote message={error} />
      <Button onClick={onRetry}>{t('retry')}</Button>
    </div>
  );
}

export function NotificationsPanel({ runId, highlightId }: { runId: number; highlightId?: number }) {
  const { data, error, loading, reload } = useAsync(() => api.listNotifications(runId), [runId]);
  if (loading) return <Spinner />;
  if (error) return <PanelState error={error} onRetry={() => void reload()} />;
  return <NoticeList notifications={data ?? []} highlightId={highlightId} />;
}
