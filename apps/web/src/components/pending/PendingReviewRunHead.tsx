// A run's head on a page of several runs, or on a one-run tab once the run has a failure: its title, what the page says of it, how many groups
// wait, and the words of its failed press.
import type { ReactNode } from 'react';
import { useT } from '../../i18n';

export interface PendingReviewRunHeadProps {
  testIdPrefix: string;
  runId: number;
  title: string;
  head?: ReactNode;
  groups: number;
  failure: string | null;
}

const dim = 'text-[11px] text-muted-foreground';

export function PendingReviewRunHead({ testIdPrefix: p, runId, title, head, groups, failure }: PendingReviewRunHeadProps) {
  const t = useT();
  return (
    <div data-testid={`${p}Run-${runId}`} className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 border-t border-border bg-muted/40 px-3 py-2">
      <h3 data-testid={`${p}RunTitle-${runId}`} className="text-[13px] font-semibold">
        {title}
      </h3>
      {head !== undefined && head !== null && <span className={dim}>{head}</span>}
      <span data-testid={`${p}RunCount-${runId}`} className={dim}>
        {groups === 1 ? t('pendingView.run.groupsOne') : t('pendingView.run.groups', { n: groups })}
      </span>
      {failure !== null && (
        <p role="alert" data-testid={`${p}RunError-${runId}`} className="w-full whitespace-pre-line text-xs text-destructive">
          {failure}
        </p>
      )}
    </div>
  );
}
