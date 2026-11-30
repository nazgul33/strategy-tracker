// One daily-log entry opened: the plan as it was logged, its orders and explanation, and the check against today's books
// (only a row the server can still check has the button).
import { useState } from 'react';

import { ibApi } from '../../api.ib';
import type { IbLogCheckDto, IbLogDto } from '../../api.ib.types';
import { errorText } from '../../errortext';
import { centsUsd, priceUsd } from '../../format';
import { useT } from '../../i18n';
import { Button, EmptyNote, ErrorNote } from '../ui';
import { IbExplain } from './IbExplain';
import { IbLogCheckResult } from './IbLogCheckResult';
import { IbOrderTable } from './IbOrderTable';
import { assumedDaySentence } from './explainText';
import { assumedSplitTexts, laterSplitTexts } from './ibEntryText';
import { blockedText, modeText, ppmPercent, refSourceText, warningText } from './ibText';

function State({ entry }: { entry: IbLogDto }) {
  const t = useT();
  const s = entry.state;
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
    [t('ib.statUnit'), centsUsd(s.unitCents)],
    [t('ib.statRef'), s.ref === null ? '—' : `${priceUsd(s.ref.price)} (${refSourceText(t, s.ref.source)})`],
    [t('ib.colLastClose'), priceUsd(s.lastClose)],
  );
  const assumedSplits = assumedSplitTexts(t, s.assumedSplits);
  const assumedDays = s.assumedDays ?? [];
  return (
    <section className="space-y-2">
      <h4 className="text-sm font-semibold">{t('ib.logState')}</h4>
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
      {assumedDays.length > 0 && (
        <div data-testid="ibLogAssumedDays" className="space-y-1 text-sm text-warning">
          {assumedDays.map((day) => (
            <p key={day.date}>{assumedDaySentence(t, day)}</p>
          ))}
        </div>
      )}
      {s.provisional && <p className="text-sm text-warning">{t('ib.provisional')}</p>}
      {s.blocked !== null && <p className="text-sm">{blockedText(t, s.blocked)}</p>}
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

export function IbLogEntry({ runId, entry }: { runId: number; entry: IbLogDto }) {
  const t = useT();
  const [check, setCheck] = useState<IbLogCheckDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setCheck(await ibApi.checkLog(runId, entry.id));
    } catch (err) {
      setCheck(null);
      setError(errorText(err, t, 'ibErr'));
    } finally {
      setBusy(false);
    }
  };

  const laterSplits = laterSplitTexts(t, entry.laterSplits);

  return (
    <div data-testid="ibLogEntry" data-log-id={entry.id} className="space-y-4 rounded border border-border bg-muted/30 p-3">
      {laterSplits.length > 0 && (
        <div data-testid="ibLogLaterSplits" className="space-y-1 text-sm text-muted-foreground">
          {laterSplits.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
      )}
      <State entry={entry} />
      <section className="space-y-1">
        <h4 className="text-sm font-semibold">{t('ib.logLoggedOrders')}</h4>
        {entry.orders.length === 0 ? <EmptyNote>{t('ib.logNoOrders')}</EmptyNote> : <IbOrderTable orders={entry.orders} testId="ibLogOrders" />}
      </section>
      {entry.explain.length > 0 && (
        <section>
          <h4 className="mb-2 text-sm font-semibold">{t('ib.explainTitle')}</h4>
          <IbExplain steps={entry.explain} />
        </section>
      )}
      {entry.checkable ? (
        <section className="space-y-2">
          <Button data-testid="ibLogCheck" busy={busy} disabled={busy} onClick={() => void run()}>
            {t('ib.logCheck')}
          </Button>
          {error !== null && <ErrorNote message={error} />}
          {check !== null && <IbLogCheckResult entry={entry} check={check} />}
        </section>
      ) : (
        <p data-testid="ibLogNotCheckable" className="text-sm text-muted-foreground">
          {t('ib.logNotCheckable')}
        </p>
      )}
    </div>
  );
}
