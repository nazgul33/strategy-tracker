import type { RunStatus } from '../api';
import { Button } from '../components/ui';
import { useT } from '../i18n';
import type { bulkPlan } from '../viewmodels';

// The bulk actions over the ticked rows; `plan` says which ids each one would send.
export function RunsListBulkBar({
  count,
  plan,
  busy,
  onRun,
  onAskClose,
}: {
  count: number;
  plan: ReturnType<typeof bulkPlan>;
  busy: boolean;
  onRun: (ids: number[], status: RunStatus) => void;
  onAskClose: () => void;
}) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-2 rounded border border-border bg-muted/40 px-3 py-2">
      <span className="text-sm font-medium">{t('bulkSelected', { count })}</span>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          busy={busy}
          disabled={busy || plan.pause.length === 0}
          onClick={() => onRun(plan.pause, 'paused')}
        >
          {t('bulkPause')} ({plan.pause.length})
        </Button>
        <Button
          busy={busy}
          disabled={busy || plan.resume.length === 0}
          onClick={() => onRun(plan.resume, 'active')}
        >
          {t('bulkResume')} ({plan.resume.length})
        </Button>
        <Button variant="danger" disabled={plan.close.length === 0} onClick={() => onAskClose()}>
          {t('bulkClose')} ({plan.close.length})
        </Button>
      </div>
    </div>
  );
}
