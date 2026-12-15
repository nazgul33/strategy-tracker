// The screenshots of a group, for a strategy's group head: each one still stored, by its number, as a thumbnail that opens the original.
import { useT } from '../../i18n';
import { ScreenshotLink } from '../ScreenshotLink';
import type { ViewGroupWire } from './pendingViewTypes';

type Shot = ViewGroupWire['shots'][number];

/** The group's screenshots whose image is still stored: those a waiting row of the group still shows as having one. */
export const storedShots = (group: ViewGroupWire): Shot[] =>
  group.shots.filter((shot) => group.lines.some(({ left }) => left !== null && left.captureId === shot.captureId && left.hasImage));

/** One item per stored screenshot, `{testIdPrefix}Shot-<runId>-<group key>-<ordinal>`; nothing when none is stored. */
export function ReviewShots({ group, testIdPrefix }: { group: ViewGroupWire; testIdPrefix: string }) {
  const t = useT();
  return (
    <>
      {storedShots(group).map((shot) => (
        <span key={shot.captureId} data-testid={`${testIdPrefix}Shot-${group.runId}-${group.key}-${shot.ordinal}`} className="flex items-center gap-1.5">
          {t('pendingView.shot', { n: shot.ordinal })}
          <ScreenshotLink captureId={shot.captureId} imgClassName="h-8 w-auto rounded border border-border" />
        </span>
      ))}
    </>
  );
}
