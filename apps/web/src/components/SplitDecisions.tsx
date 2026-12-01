import { useState } from 'react';
import type { HoldExplanationDto, SplitDecisionDto } from '../api.splitcalendar';
import { nyDate } from '../format';
import { useT } from '../i18n';
import { factorText } from '../pricebarhold';
import { ratioWords } from '../splitratio';
import { PriceBarRestartDialog } from './PriceBarRestartDialog';
import { useSplitDecision } from './useSplitDecision';
import { Button, ErrorNote, SectionTitle } from './ui';

const TEXT = 'text-sm';
const LINE = 'mt-1 text-xs text-muted-foreground';

/**
 * "Needs your decision": what only the owner can decide, each item with its evidence and its buttons. Rendered from the board the
 * Settings page reads; every decision (and a restart) says through `onChanged` that the board and the candle table are to be read
 * again. Nothing is shown while there is no decision and nothing was just decided.
 */
export function SplitDecisions({ decisions, onChanged }: { decisions: SplitDecisionDto[]; onChanged: () => void }) {
  const t = useT();
  const { busy, decided, error, decide } = useSplitDecision(onChanged);
  const [restarting, setRestarting] = useState<string | null>(null);

  const contextText = (c: HoldExplanationDto) =>
    t(c.kind === 'calendar' ? 'settings.decisions.contextCalendar' : 'settings.decisions.contextLagging', {
      ratio: ratioWords(t, { numerator: c.numerator, denominator: c.denominator, ratioText: '' }),
      date: c.effectiveOn,
    });

  const button = (label: string, onClick: () => void, variant?: 'primary') => (
    <Button variant={variant} disabled={busy} onClick={onClick}>{label}</Button>
  );

  const entryButtons = (d: Exclude<SplitDecisionDto, { kind: 'prices-changed' }>) =>
    d.kind === 'not-seen' ? (
      <>
        {button(t('settings.decisions.watch'), () => void decide(d.entry.id, 'watch'))}
        {button(t('settings.decisions.dismiss'), () => void decide(d.entry.id, 'dismiss'))}
      </>
    ) : (
      button(t('settings.decisions.ack'), () => void decide(d.entry.id, 'ack'))
    );

  const items = decisions.map((d) => {
    if (d.kind === 'prices-changed') {
      const date = nyDate(d.since);
      const text = d.compared !== null && d.differed !== null && d.factorPpm !== null
        ? t('settings.decisions.pricesChanged', { ticker: d.ticker, date, differed: d.differed, compared: d.compared, factor: factorText(d.factorPpm) })
        : t('settings.decisions.pricesChangedOld', { ticker: d.ticker, date });
      return (
        <li key={`prices-changed-${d.ticker}`} data-testid={`decision-prices-changed-${d.ticker}`} className="rounded-lg border border-border p-3">
          <p data-decision-text className={TEXT}>{text}</p>
          {d.context !== null && <p data-decision-context className={LINE}>{contextText(d.context)}</p>}
          <div className="mt-2 flex flex-wrap gap-2">{button(t('settings.bars.restart'), () => setRestarting(d.ticker))}</div>
        </li>
      );
    }
    const e = d.entry;
    const calendar = ratioWords(t, e);
    const text = d.kind === 'not-seen'
      ? t('settings.decisions.notSeen', { ticker: e.ticker, ratio: calendar, date: e.effectiveOn })
      : t('settings.decisions.ratiosDiffer', {
          ticker: e.ticker, calendarRatio: calendar, date: e.effectiveOn,
          recordedRatio: ratioWords(t, { numerator: d.recorded.numerator, denominator: d.recorded.denominator, ratioText: '' }),
        });
    return (
      <li key={`${d.kind}-${e.id}`} data-testid={`decision-${d.kind}-${e.id}`} className="rounded-lg border border-border p-3">
        <p data-decision-text className={TEXT}>{text}</p>
        <div className="mt-2 flex flex-wrap gap-2">{entryButtons(d)}</div>
      </li>
    );
  });

  return (
    <>
      {(decisions.length > 0 || decided) && (
        <section data-testid="split-decisions" className="mb-6">
          <SectionTitle>{t('settings.decisions.title')}</SectionTitle>
          {decided && <p data-decisions-note role="status" className="mb-2 text-sm text-warning">{t('settings.decisions.decided')}</p>}
          {error !== null && <ErrorNote message={error} />}
          <ul className="space-y-2">{items}</ul>
        </section>
      )}
      {restarting !== null && (
        <PriceBarRestartDialog ticker={restarting} onClose={() => setRestarting(null)} onDone={onChanged} />
      )}
    </>
  );
}
