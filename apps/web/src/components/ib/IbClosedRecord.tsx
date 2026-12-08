// The line under a closed run's header: the day its record ends. Nothing for a run that is not closed or has no known day.
import type { IbRunDto } from '../../api.ib.types';
import { isoDate } from '../../format';
import { useT } from '../../i18n';

export function IbClosedRecord({ run }: { run: IbRunDto }) {
  const t = useT();
  if (run.status !== 'closed' || !run.closedOn) return null;
  return (
    <p data-testid="ibClosedRecord" className="text-sm text-muted-foreground">
      {t('ib.closedRecord', { date: isoDate(run.closedOn) })}
    </p>
  );
}
