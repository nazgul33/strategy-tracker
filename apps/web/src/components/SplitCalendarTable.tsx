import type { SplitBoardDto, SplitDecisionAction, SplitEntryRowDto } from '../api.splitcalendar';
import { isoDate, nyDateTime } from '../format';
import { useT } from '../i18n';
import { ratioWords } from '../splitratio';
import { Button, EmptyNote, SectionTitle, TableWrap, Td, Th } from './ui';

/** The server takes a dismissal until a provider's split records the entry; a dismissal can be taken back. */
const DISMISSIBLE = new Set(['upcoming', 'waiting', 'run']);

// newest day first, then by ticker
const newestFirst = (a: SplitEntryRowDto, b: SplitEntryRowDto): number =>
  a.effectiveOn < b.effectiveOn ? 1 : a.effectiveOn > b.effectiveOn ? -1 : a.ticker.localeCompare(b.ticker) || a.id - b.id;

/**
 * "Split calendar": the entries of the collected tickers with their state, the time the calendar was last read (New York time)
 * and a warning when that is more than two days ago (not for a calendar that was never read: the server sends `stale` then too).
 * Rendered from the board the Settings page reads; a dismissal or a "Take back" goes through the page's `decide`, one request at
 * a time for both lists (`busy` turns off every button).
 * A `decision` entry can be dismissed only while a `not-seen` item is open for it: a `ratios-differ` item exists only when a
 * provider's split records the entry, and the server refuses a dismissal then.
 */
export function SplitCalendarTable({ board, busy, decide }: {
  board: SplitBoardDto;
  busy: boolean;
  decide: (id: number, action: SplitDecisionAction) => void | Promise<void>;
}) {
  const t = useT();
  const entries = [...board.entries].sort(newestFirst);
  const notSeen = new Set(board.decisions.flatMap((d) => (d.kind === 'not-seen' ? [d.entry.id] : [])));
  const dismissible = (e: SplitEntryRowDto): boolean => DISMISSIBLE.has(e.state) || (e.state === 'decision' && notSeen.has(e.id));

  return (
    <section data-testid="split-calendar" className="mb-6">
      <SectionTitle>{t('settings.splits.title')}</SectionTitle>
      <p data-split-read className="mb-2 text-xs text-muted-foreground">
        {board.readAt === null ? t('settings.splits.neverRead') : t('settings.splits.readAt', { time: nyDateTime(board.readAt) })}
      </p>
      {board.stale && board.readAt !== null && <p data-split-stale role="status" className="mb-2 text-sm text-warning">{t('settings.splits.stale')}</p>}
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
                  {dismissible(e) && (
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
