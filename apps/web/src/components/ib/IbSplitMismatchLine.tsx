// One line per answer to a recorded split whose ratio is not the recorded one; nothing without one.
import type { IbSplitMismatchDto } from '../../api.ib.types';
import { isoDate } from '../../format';
import { useT } from '../../i18n';

export function IbSplitMismatchLine({ mismatches }: { mismatches: IbSplitMismatchDto[] }) {
  const t = useT();
  if (mismatches.length === 0) return null;
  return (
    <div data-testid="ibSplitMismatch" className="space-y-1 rounded-lg border border-warning/40 bg-warning/10 p-4">
      {mismatches.map((m) => (
        <p key={m.effectiveOn} data-testid={`ibSplitMismatch-${m.effectiveOn}`} className="text-sm tabular-nums">
          {t('ib.splitMismatch', { date: isoDate(m.effectiveOn), num: m.ratioNum, den: m.ratioDen, rnum: m.recordedNum, rden: m.recordedDen })}
        </p>
      ))}
    </div>
  );
}
