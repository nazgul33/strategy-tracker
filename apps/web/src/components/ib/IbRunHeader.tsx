import type { RunStatus } from '../../api';
import type { IbRunDto } from '../../api.ib.types';
import { useStamp } from '../../displayZone';
import { costPercentText } from '../../format';
import { useT } from '../../i18n';
import { enumLabelKey, runStatusTone, type RunAction } from '../../viewmodels';
import { Badge, Button } from '../ui';
import { IbClosedRecord } from './IbClosedRecord';

// The run page's header: the name, status and cost line, and the status, upload and settings buttons.
export function IbRunHeader({
  run,
  actions,
  busyStatus,
  onAskClose,
  onPressStatus,
  onUpload,
  onSettings,
}: {
  run: IbRunDto;
  actions: RunAction[];
  busyStatus: RunStatus | null;
  onAskClose: () => void;
  onPressStatus: (action: 'pause' | 'resume') => void;
  /** Absent on an account run: its fills come from its broker account, and the server refuses a screenshot. */
  onUpload?: () => void;
  onSettings: () => void;
}) {
  const t = useT();
  const stamp = useStamp();
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold">
          {run.name}
          <span className="font-mono text-sm text-muted-foreground">{run.ticker}</span>
          <Badge tone={runStatusTone(run.status)}>{t(enumLabelKey('status', run.status))}</Badge>
        </h1>
        <p className="text-sm text-muted-foreground">
          {costPercentText(run.costPpm)} · {stamp(run.createdAt)}
        </p>
        <IbClosedRecord run={run} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {actions.map((action) =>
          action === 'close' ? (
            <Button key={action} variant="danger" disabled={busyStatus !== null} onClick={() => onAskClose()}>
              {t('actionClose')}
            </Button>
          ) : (
            <Button
              key={action}
              variant={action === 'pause' ? 'secondary' : 'primary'}
              busy={busyStatus === (action === 'pause' ? 'paused' : 'active')}
              disabled={busyStatus !== null}
              onClick={() => onPressStatus(action)}
            >
              {t(action === 'pause' ? 'actionPause' : 'actionResume')}
            </Button>
          ),
        )}
        {onUpload !== undefined && (
          <Button data-testid="uploadScreenshot" variant="secondary" onClick={() => onUpload()}>
            {t('upload.title')}
          </Button>
        )}
        {run.status !== 'closed' && <Button onClick={() => onSettings()}>{t('ib.settings')}</Button>}
      </div>
    </div>
  );
}
