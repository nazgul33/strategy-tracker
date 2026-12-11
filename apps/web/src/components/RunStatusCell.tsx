// The status cell of a run list row: the status badge and, while the run is held for a split, the "Split hold" badge.
import type { RunStatus } from '../api';
import type { SplitHoldBadgeDto } from '../api.runsplits.types';
import { isoDate } from '../format';
import { useT } from '../i18n';
import { ratioWords } from '../splitratio';
import { enumLabelKey, runStatusTone } from '../viewmodels';
import { Badge } from './ui';

export function RunStatusCell({ id, status, splitHold }: { id: number; status: RunStatus; splitHold?: SplitHoldBadgeDto | null }) {
  const t = useT();
  const readable = splitHold?.numerator != null && splitHold.denominator != null;
  const title = !splitHold
    ? ''
    : readable
      ? t('splitHold.badgeTitle', {
          ratio: ratioWords(t, { ...splitHold, ratioText: `${splitHold.numerator}:${splitHold.denominator}` }),
          date: isoDate(splitHold.effectiveOn),
        })
      : t('splitHold.badgeTitleUnread', { date: isoDate(splitHold.effectiveOn) });
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={runStatusTone(status)}>{t(enumLabelKey('status', status))}</Badge>
      {splitHold && (
        <span data-testid={`splitHoldBadge-${id}`} title={title}>
          <Badge tone="warning">{t('splitHold.badge')}</Badge>
        </span>
      )}
    </span>
  );
}
