// What became of today's orders after an answer or a Resume, in the words of the Telegram replies, and the note a run page keeps
// of it (the banners that ask are remounted after every answer).
import type { RunDto } from '../api';
import type { OutOrderDto, TodayAnswerDto } from '../api.splitpause.types';
import type { Translate } from '../errortext';
import { priceUsd } from '../format';
import { useT } from '../i18n';

/** The note of a run page: today's answer, or a line of its own (a take-back, a count). `openOn`: shown only while the run's open split is that day's. */
export type SplitNote =
  | { today: TodayAnswerDto; cycleKept?: boolean }
  | { key: string; params?: Record<string, string | number>; openOn?: string };

const price = (myriadths: string): string => priceUsd(myriadths).replace('$', '');

function orderText(t: Translate, o: Pick<OutOrderDto, 'side' | 'type' | 'shares' | 'price'>): string {
  const head = `${t(`splitPause.side.${o.side}`)} ${t(`splitPause.type.${o.type}`)} ${o.shares}`;
  return o.price === null ? head : `${head} @ ${price(o.price)}`;
}

function fillText(t: Translate, answer: Extract<TodayAnswerDto, { kind: 'fill' }>): string {
  const { voided, numerator, denominator } = answer;
  const fills = answer.fills
    .map((f) => {
      const fill = `${t(`splitPause.side.${f.side}`)} ${f.shares} @ ${price(f.price)}`;
      return f.waiting ? t('splitPause.today.fill.waiting', { fill }) : fill;
    })
    .join(', ');
  const parts = [t('splitPause.today.fill.head', { fills })];
  if (voided.length > 0) {
    parts.push(t('splitPause.today.fill.voided', { voided: voided.map((o) => orderText(t, o)).join(', ') }));
    // With a ratio, `then` is null when less than one share is left: such an order has no new order to list.
    const left = voided.flatMap((o) => (o.then === null ? [] : [{ ...o, ...o.then }]));
    if (numerator !== null && denominator !== null && left.length > 0) {
      const figures = left.map((o) => orderText(t, o)).join(', ');
      parts.push(t('splitPause.today.fill.split', { ratio: t('splitPause.ratio', { num: numerator, den: denominator }), new: figures }));
    }
  }
  parts.push(t('splitPause.today.fill.tail'));
  return parts.join(' ');
}

/** Null: there is nothing to say (a run that is not active). `page`: how the sentence names the run's page. */
function todayText(t: Translate, answer: TodayAnswerDto, ticker: string, page: string): string | null {
  if (answer.kind === 'sent') return t(answer.same ? 'splitPause.today.same' : 'splitPause.today.sent');
  if (answer.kind === 'fill') return fillText(t, answer);
  return answer.why === 'inactive' ? null : t(`splitPause.today.${answer.why}`, { ticker, page });
}

/** `name`: the run it is about, on the runs list. Without it the note stands on the run's own page. */
export function TodayAnswerNote({ answer, ticker, name }: { answer: TodayAnswerDto; ticker: string; name?: string }) {
  const t = useT();
  const text = todayText(t, answer, ticker, t(name === undefined ? 'splitPause.page.this' : 'splitPause.page.run'));
  return text === null ? null : (
    <p data-testid="todayAnswerNote" role="status" className="text-sm">
      {name === undefined ? text : `${name}: ${text}`}
    </p>
  );
}

/** A run that is still paused after the answer, and that no split paused, is one the owner paused himself: the note says so. */
export function RunSplitNote({ note, run, openOn }: { note: SplitNote | null; run: Pick<RunDto, 'ticker' | 'status' | 'pauseCause'>; openOn?: string }) {
  const t = useT();
  if (note === null || ('openOn' in note && note.openOn !== openOn)) return null;
  return (
    <div className="space-y-1">
      {'today' in note ? (
        <>
          <TodayAnswerNote answer={note.today} ticker={run.ticker} />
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
      {run.status === 'paused' && run.pauseCause === null && (
        <p data-testid="splitPauseStays" className="text-sm text-muted-foreground">
          {t('splitPause.stays')}
        </p>
      )}
    </div>
  );
}
