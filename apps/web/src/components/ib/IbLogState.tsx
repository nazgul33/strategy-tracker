// The state a plan was computed from: the figures, the assumed splits, the provisional and blocked notes and the warnings. Shared by a
// daily-log entry and a simulated day; `title` replaces the heading and `simulated` leaves out the provisional note, whose Telegram
// resend does not exist for a simulated day.
import type { IbLogStateDto } from '../../api.ib.types';
import { centsUsd, priceUsd } from '../../format';
import { useT } from '../../i18n';
import { assumedSplitTexts } from './ibEntryText';
import { blockedText, modeText, ppmPercent, refSourceText, warningText } from './ibText';

export function IbLogState({ state: s, title, simulated }: { state: IbLogStateDto; title?: string; simulated?: boolean }) {
  const t = useT();
  const reverse = s.mode === 'reverse';
  const items: [string, string | number][] = [
    [t('ib.colCycle'), s.cycleSeq],
    [t('ib.colMode'), modeText(t, s.kind, s.reverseDay)],
    [t('ib.colT'), s.t],
  ];
  if (!reverse) items.push([t('ib.statStar'), s.starPpm === null ? '—' : `${ppmPercent(s.starPpm)}%`]);
  items.push(
    [t(reverse ? 'ib.statStarPriceReverse' : 'ib.statStarPrice'), priceUsd(s.starPrice)],
    [t('ib.statAvg'), priceUsd(s.avg)],
    [t('ib.colShares'), s.shares],
    [t('ib.colCash'), centsUsd(s.cashCents)],
    typeof s.budgetCents === 'number' ? [t('ib.statBudget'), centsUsd(s.budgetCents)] : [t('ib.statUnit'), centsUsd(s.unitCents ?? null)],
    [t('ib.statRef'), s.ref === null ? '—' : `${priceUsd(s.ref.price)} (${refSourceText(t, s.ref.source)})`],
    [t('ib.colLastClose'), priceUsd(s.lastClose)],
  );
  const assumedSplits = assumedSplitTexts(t, s.assumedSplits);
  return (
    <section className="space-y-2">
      <h4 className="text-sm font-semibold">{title ?? t('ib.logState')}</h4>
      <dl data-testid="ibLogState" className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3 lg:grid-cols-4">
        {items.map(([label, value]) => (
          <div key={label} className="flex flex-wrap gap-x-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {assumedSplits.length > 0 && (
        <div data-testid="ibLogAssumedSplits" className="space-y-1 text-sm tabular-nums text-warning">
          {assumedSplits.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
      )}
      {s.provisional && !simulated && <p className="text-sm text-warning">{t('ib.provisional')}</p>}
      {s.blocked !== null && <p className="text-sm">{blockedText(t, s.blocked, s.waitingClose ?? null)}</p>}
      {s.warnings.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-sm text-warning">
          {s.warnings.map((w) => (
            <li key={w}>{warningText(t, w)}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
