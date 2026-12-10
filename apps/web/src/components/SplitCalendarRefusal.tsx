import { useState } from 'react';
import { splitCalendarApi, type RefusalDto } from '../api.splitcalendar';
import { errorText } from '../errortext';
import { nyDate } from '../format';
import { useT } from '../i18n';
import { Button, ErrorNote } from './ui';

/**
 * The split calendar's refused read, above the calendar table: what the newest list lacks (five examples at most), the two buttons
 * "Accept the new list" and "Keep refusing", and after "Keep refusing" the day it was chosen with only "Accept" left. Both buttons
 * are off while a request runs. An answer of `stale` (the question is gone or a newer one was sent) says so and reads the board
 * again, as does every answer that was stored; `accepted-later` (the list cannot be read just now) says that it is applied at the
 * next read (as does a stored answer `accept`, which waits for that read). A failed request shows its note and leaves the buttons on.
 */
export function SplitCalendarRefusal({ refusal, onChanged }: { refusal: RefusalDto; onChanged: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<'stale' | 'later' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const answer = async (action: 'accept' | 'keep') => {
    if (busy) return;
    setBusy(true);
    setLine(null);
    setError(null);
    try {
      const result = await splitCalendarApi.answerRefusal(action, refusal.token);
      if (result === 'stale') setLine('stale');
      else if (result === 'accepted-later') setLine('later');
      onChanged();
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  const examples = refusal.examples.map((e) => `${e.ticker} ${e.effectiveOn}`).join(', ');
  return (
    <section data-testid="split-refusal" className="mb-6 rounded-lg border border-warning/40 bg-warning/10 p-3">
      <p data-refusal-text className="text-sm">
        {t('settings.splits.refusal', { missing: refusal.missing, listed: refusal.listed, date: nyDate(refusal.since), examples })}
      </p>
      {refusal.answer === 'keep' && (
        <p data-refusal-kept className="mt-1 text-xs text-muted-foreground">
          {t('settings.splits.refusalKept', { date: nyDate(refusal.answeredAt) })}
        </p>
      )}
      {line === 'stale' && <p data-refusal-stale className="mt-1 text-xs text-muted-foreground">{t('settings.splits.refusalStale')}</p>}
      {(line === 'later' || refusal.answer === 'accept') && <p data-refusal-later className="mt-1 text-xs text-muted-foreground">{t('settings.splits.refusalLater')}</p>}
      {error !== null && <div className="mt-2"><ErrorNote message={error} /></div>}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button data-refusal-accept variant="primary" disabled={busy} onClick={() => void answer('accept')}>{t('settings.splits.refusalAccept')}</Button>
        {refusal.answer !== 'keep' && (
          <Button data-refusal-keep disabled={busy} onClick={() => void answer('keep')}>{t('settings.splits.refusalKeep')}</Button>
        )}
      </div>
    </section>
  );
}
