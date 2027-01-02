// The status of a run in a list or on the Dashboard: the status badge and, while the run has an open split or waits for the Resume its
// split left, what is left to do about it. `note`: a further line a page has about the run.
import type { RunStatus } from '../api';
import type { OpenSplitDto, RunPauseCauseDto } from '../api.splitpause.types';
import { useT } from '../i18n';
import { enumLabelKey, runStatusTone } from '../viewmodels';
import { causeOf, SplitPauseLine } from './SplitPauseLine';
import { Badge } from './ui';

const LINE = 'block min-w-40 max-w-56 whitespace-normal text-xs text-warning';

interface RunStatusCellProps {
  id: number;
  status: RunStatus;
  splitHold?: OpenSplitDto | null;
  pauseCause?: RunPauseCauseDto;
  note?: string | null;
}

export function RunStatusCell({ id, status, splitHold, pauseCause, note }: RunStatusCellProps) {
  const t = useT();
  const cause = causeOf({ status, pauseCause });
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Badge tone={runStatusTone(status)}>{t(enumLabelKey('status', status))}</Badge>
      {(splitHold || cause === 'split') && (
        <span data-testid={`splitHoldBadge-${id}`} className={LINE}>
          <SplitPauseLine split={splitHold ?? null} pauseCause={cause} />
        </span>
      )}
      {note && (
        <span data-testid={`runNote-${id}`} className={LINE}>
          {note}
        </span>
      )}
    </span>
  );
}
