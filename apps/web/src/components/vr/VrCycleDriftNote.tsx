// The note under a VR run's header when the book has drifted from the shares the current cycle opened with.
import type { VrRunDetailDto } from '../../api.vr.types';
import { useT } from '../../i18n';

export function VrCycleDriftNote({ drift }: { drift: NonNullable<VrRunDetailDto['cycleDrift']> }) {
  const t = useT();
  return (
    <p role="status" data-testid="vrCycleDrift" className="rounded-md bg-warning/10 px-2 py-1.5 text-sm text-warning">
      {t('vr.cycleDrift', { open: drift.openShares, expected: drift.expectedShares })}
    </p>
  );
}
