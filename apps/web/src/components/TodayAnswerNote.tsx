// What became of today's orders after an answer or a Resume, in the words of the Telegram replies, and the note a run page keeps
// of it (the banners that ask are remounted after every answer).
import { Fragment } from 'react';

import type { RunDto } from '../api';
import type { TodayAnswerDto } from '../api.splitpause.types';
import type { Translate } from '../errortext';
import { ET, isoDate } from '../format';
import { useT } from '../i18n';
import { OrderLines, orderPrice, splitOrderText, type SplitOrder } from './SplitPauseParts';

/** The note of a run page: today's answer, or a line of its own (a take-back, a count). `openOn`: shown only while the run's open split is that day's. */
export type SplitNote =
  | { today: TodayAnswerDto; cycleKept?: boolean }
  | { key: string; params?: Record<string, string | number>; openOn?: string };

type FillAnswer = Extract<TodayAnswerDto, { kind: 'fill' }>;

/** Today's fill in its parts: a run page shows the orders as lists, a runs list writes the parts as one sentence. */
function fillParts(t: Translate, answer: FillAnswer): { head: string; lists: { label: string; orders: SplitOrder[] }[]; tail: string } {
  const { voided, numerator, denominator } = answer;
  const fills = answer.fills
    .map((f) => {
      const fill = `${t(`splitPause.side.${f.side}`)} ${f.shares} @ ${orderPrice(f.price)}`;
      return f.waiting ? t('splitPause.today.fill.waiting', { fill }) : fill;
    })
    .join(', ');
  const lists: { label: string; orders: SplitOrder[] }[] = [];
  if (voided.length > 0) {
    lists.push({ label: t('splitPause.today.fill.voidedLabel'), orders: voided });
    // With a ratio, `then` is null when less than one share is left: such an order has no new order to list.
    const left = voided.flatMap((o) => (o.then === null ? [] : [{ ...o, ...o.then }]));
    if (numerator !== null && denominator !== null && left.length > 0) {
      lists.push({ label: t('splitPause.today.fill.splitLabel', { ratio: t('splitPause.ratio', { num: numerator, den: denominator }) }), orders: left });
    }
  }
  return { head: t('splitPause.today.fill.head', { fills }), lists, tail: t('splitPause.today.fill.tail') };
}

/** The list this answer's new orders replace: the New York time it was fixed, and the day both are of. */
interface Replaced {
  time: string;
  date: string;
}

/** Null: there is nothing to say (a run that is not active). `page`: how the sentence names the run's page. */
function todayText(t: Translate, answer: TodayAnswerDto, ticker: string, page: string, replaced?: Replaced): string | null {
  if (answer.kind === 'sent') {
    if (answer.same) return t('splitPause.today.same');
    return replaced === undefined ? t('splitPause.today.sent') : t('splitPause.today.sentReplaces', { time: replaced.time, date: isoDate(replaced.date) });
  }
  if (answer.kind === 'fill') {
    const { head, lists, tail } = fillParts(t, answer);
    return [head, ...lists.map((l) => `${l.label} ${l.orders.map((o) => splitOrderText(t, o)).join(', ')}.`), tail].join(' ');
  }
  return answer.why === 'inactive' ? null : t(`splitPause.today.${answer.why}`, { ticker, page });
}

/** The note on the run's own page. */
export function TodayAnswerNote({ answer, ticker, replaced }: { answer: TodayAnswerDto; ticker: string; replaced?: Replaced }) {
  const t = useT();
  if (answer.kind === 'fill') {
    const { head, lists, tail } = fillParts(t, answer);
    return (
      <div data-testid="todayAnswerNote" role="status" className="space-y-1 text-sm">
        <p>{head}</p>
        {lists.map((l) => (
          <Fragment key={l.label}>
            <p>{l.label}</p>
            <OrderLines orders={l.orders} />
          </Fragment>
        ))}
        <p>{tail}</p>
      </div>
    );
  }
  const text = todayText(t, answer, ticker, t('splitPause.page.this'), replaced);
  return text === null ? null : (
    <p data-testid="todayAnswerNote" role="status" className="text-sm">
      {text}
    </p>
  );
}

/** The answers of several runs, on a runs list: each sentence once, with the names of the runs it is for. */
export function TodayAnswerGroups({ runs }: { runs: { name: string; ticker: string; today: TodayAnswerDto }[] }) {
  const t = useT();
  const page = t('splitPause.page.run');
  const names = new Map<string, string[]>();
  for (const run of runs) {
    const text = todayText(t, run.today, run.ticker, page);
    if (text !== null) names.set(text, [...(names.get(text) ?? []), run.name]);
  }
  return [...names].map(([text, of]) => (
    <p key={text} data-testid="todayAnswerNote" role="status" className="text-sm">
      {text} <span className="text-muted-foreground">({of.join(', ')})</span>
    </p>
  ));
}

interface RunSplitNoteProps {
  note: SplitNote | null;
  run: Pick<RunDto, 'ticker' | 'status' | 'pauseCause'>;
  openOn?: string;
  /** IB: the New York time (`HH:MM`) of the list that today's new orders replace, and `today`, the day of both. */
  replacesAt?: string | null;
  today?: string;
}

/**
 * A run that is still paused after the answer, and that no split paused, is one the owner paused himself: the note says so. Beside what became
 * of today's orders only where the server says the run does not go on: while the page reads the run again, and after a failed read, its run is
 * the one from before the answer.
 */
export function RunSplitNote({ note, run, openOn, replacesAt, today }: RunSplitNoteProps) {
  const t = useT();
  if (note === null || ('openOn' in note && note.openOn !== openOn)) return null;
  const replaced = replacesAt && today ? { time: `${replacesAt} ${ET}`, date: today } : undefined;
  const goesOn = 'today' in note && !(note.today.kind === 'none' && note.today.why === 'inactive');
  return (
    <div className="space-y-1">
      {'today' in note ? (
        <>
          <TodayAnswerNote answer={note.today} ticker={run.ticker} replaced={replaced} />
          {note.cycleKept && (
            <p data-testid="splitCycleKept" role="status" className="text-sm">
              {t('splitPause.cycleKept')}
            </p>
          )}
        </>
      ) : (
        <p data-testid="splitNote" role="status" className="text-sm">
          {t(note.key, note.params)}
        </p>
      )}
      {!goesOn && run.status === 'paused' && run.pauseCause === null && (
        <p data-testid="splitPauseStays" className="text-sm text-muted-foreground">
          {t('splitPause.stays')}
        </p>
      )}
    </div>
  );
}
