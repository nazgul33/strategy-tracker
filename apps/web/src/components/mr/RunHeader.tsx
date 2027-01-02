// Run detail header: title block and the lifecycle / add-fill / upload actions row.
import type { RunDetailDto, RunStatus } from '../../api';
import { useStamp } from '../../displayZone';
import { centsUsd, costPercentText } from '../../format';
import { useT } from '../../i18n';
import { enumLabelKey, runActions, runStatusTone } from '../../viewmodels';
import { Badge, Button } from '../ui';

export function MrRunHeader({
  run,
  busyStatus,
  onEditPool,
  onAskClose,
  onSetStatus,
  addingFill = false,
  onAddFill,
  onUpload,
  runClosed = false,
  resumeInBanner = false,
}: {
  run: Pick<RunDetailDto, 'name' | 'ticker' | 'status' | 'strategyKey' | 'costPpm' | 'poolCents' | 'createdAt'>;
  busyStatus: RunStatus | null;
  onEditPool: () => void;
  onAskClose: () => void;
  onSetStatus: (status: RunStatus) => void;
  /** The run is being read again before the Add fill dialog opens. */
  addingFill?: boolean;
  onAddFill: () => void;
  /** Absent on an account run: its fills come from its broker account, and the server refuses a screenshot. */
  onUpload?: () => void;
  /** A closed run is a record: the server refuses a manual fill and a pinned screenshot, so Add fill and Upload screenshot are not offered. */
  runClosed?: boolean;
  /** The split banner offers Resume, so the header does not. */
  resumeInBanner?: boolean;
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
          {run.strategyKey === 'mean-reversion' ? t('runStrategyMr') : run.strategyKey} · {costPercentText(run.costPpm)}{' '}
          · {centsUsd(run.poolCents)} · {stamp(run.createdAt)}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={onEditPool}>{t('poolEdit')}</Button>
        {runActions(run.status).filter((action) => !(action === 'resume' && resumeInBanner)).map((action) =>
          action === 'close' ? (
            <Button key={action} variant="danger" onClick={onAskClose}>
              {t('actionClose')}
            </Button>
          ) : (
            <Button
              key={action}
              variant={action === 'pause' ? 'secondary' : 'primary'}
              busy={busyStatus === (action === 'pause' ? 'paused' : 'active')}
              onClick={() => onSetStatus(action === 'pause' ? 'paused' : 'active')}
            >
              {t(action === 'pause' ? 'actionPause' : 'actionResume')}
            </Button>
          ),
        )}
        {!runClosed && (
          <Button data-testid="tabManual" variant="secondary" busy={addingFill} onClick={onAddFill}>
            {t('tabManual')}
          </Button>
        )}
        {!runClosed && onUpload !== undefined && (
          <Button data-testid="uploadScreenshot" variant="secondary" onClick={onUpload}>
            {t('upload.title')}
          </Button>
        )}
      </div>
    </div>
  );
}
