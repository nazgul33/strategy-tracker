// The status of a run in a list or on the Dashboard: the status badge and, while the run has an open split, what is left to do about it.
import type { RunStatus } from '../api';
import type { OpenSplitDto, RunPauseCauseDto } from '../api.splitpause.types';
import { useT } from '../i18n';
import { enumLabelKey, runStatusTone } from '../viewmodels';
import { causeOf, SplitPauseLine } from './SplitPauseLine';
import { Badge } from './ui';

export function RunStatusCell({ id, status, splitHold, pauseCause }: { id: number; status: RunStatus; splitHold?: OpenSplitDto | null; pauseCause?: RunPauseCauseDto }) {
  const t = useT();
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Badge tone={runStatusTone(status)}>{t(enumLabelKey('status', status))}</Badge>
      {splitHold && (
        <span data-testid={`splitHoldBadge-${id}`} className="block min-w-40 max-w-56 whitespace-normal text-xs text-warning">
          <SplitPauseLine split={splitHold} pauseCause={causeOf({ status, pauseCause })} />
        </span>
      )}
    </span>
  );
}
