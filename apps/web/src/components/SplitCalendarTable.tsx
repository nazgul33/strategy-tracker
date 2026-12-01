import type { SplitBoardDto, SplitEntryRowDto } from '../api.splitcalendar';
import { isoDate, nyDateTime } from '../format';
import { useT } from '../i18n';
import { ratioWords } from '../splitratio';
import { useSplitDecision } from './useSplitDecision';
import { Button, EmptyNote, ErrorNote, SectionTitle, TableWrap, Td, Th } from './ui';

/** An entry can be dismissed until a provider's split records it; a dismissal can be taken back. */
const DISMISSIBLE = new Set(['upcoming', 'waiting', 'decision']);

// newest day first, then by ticker
const newestFirst = (a: SplitEntryRowDto, b: SplitEntryRowDto): number =>
  a.effectiveOn < b.effectiveOn ? 1 : a.effectiveOn > b.effectiveOn ? -1 : a.ticker.localeCompare(b.ticker) || a.id - b.id;

/**
 * "Split calendar": the entries of the collected tickers with their state, the time the calendar was last read (New York time)
 * and a warning when that is more than two days ago. Rendered from the board the Settings page reads; a dismissal or a "Take back"
 * says through `onChanged` that the board and the candle table are to be read again.
 */
export function SplitCalendarTable({ board, onChanged }: { board: SplitBoardDto; onChanged: () => void }) {
  const t = useT();
  const { busy, decided, error, decide } = useSplitDecision(onChanged);
  const entries = [...board.entries].sort(newestFirst);

  return (
    <section data-testid="split-calendar" className="mb-6">
      <SectionTitle>{t('settings.splits.title')}</SectionTitle>
      <p data-split-read className="mb-2 text-xs text-muted-foreground">
        {board.readAt === null ? t('settings.splits.neverRead') : t('settings.splits.readAt', { time: nyDateTime(board.readAt) })}
      </p>
      {board.stale && <p data-split-stale role="status" className="mb-2 text-sm text-warning">{t('settings.splits.stale')}</p>}
      {decided && <p data-split-note role="status" className="mb-2 text-sm text-warning">{t('settings.decisions.decided')}</p>}
      {error !== null && <ErrorNote message={error} />}
      {entries.length === 0 ? (
        <EmptyNote>{t('settings.splits.empty')}</EmptyNote>
      ) : (
        <TableWrap>
          <thead>
            <tr>
              <Th>{t('settings.bars.colTicker')}</Th>
              <Th>{t('settings.splits.colDay')}</Th>
              <Th>{t('settings.splits.colRatio')}</Th>
              <Th>{t('settings.bars.colState')}</Th>
              <Th className="text-right">{t('fillColActions')}</Th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id} data-testid={`split-entry-${e.id}`}>
                <Td className="font-mono">{e.ticker}</Td>
                <Td className="whitespace-nowrap tabular-nums">{isoDate(e.effectiveOn)}</Td>
                <Td className="whitespace-nowrap">{ratioWords(t, e)}</Td>
                <Td>{t(`settings.splits.state.${e.state}`)}</Td>
                <Td className="text-right">
                  {DISMISSIBLE.has(e.state) && (
                    <Button disabled={busy} onClick={() => void decide(e.id, 'dismiss')}>{t('settings.decisions.dismiss')}</Button>
                  )}
                  {e.state === 'dismissed' && (
                    <Button disabled={busy} onClick={() => void decide(e.id, 'restore')}>{t('settings.splits.restore')}</Button>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
    </section>
  );
}
