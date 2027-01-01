// What became of today's orders after an answer or a Resume, in the words of the Telegram replies, and the note a run page keeps
// of it (the banners that ask are remounted after every answer).
import type { RunDto } from '../api';
import type { OutOrderDto, TodayAnswerDto } from '../api.splitpause.types';
import type { Translate } from '../errortext';
import { priceUsd } from '../format';
import { useT } from '../i18n';

/** The note of a run page: today's answer, or a line of its own (a take-back, a count). */
export type SplitNote = { today: TodayAnswerDto } | { key: string; params?: Record<string, string | number> };

const price = (myriadths: string): string => priceUsd(myriadths).replace('$', '');

function orderText(t: Translate, o: OutOrderDto): string {
  const head = `${t(`splitPause.side.${o.side}`)} ${t(`splitPause.type.${o.type}`)} ${o.shares}`;
  return o.price === null ? head : `${head} @ ${price(o.price)}`;
}

function thenText(t: Translate, o: OutOrderDto, then: NonNullable<OutOrderDto['then']>): string {
  const params = { order: orderText(t, o), shares: then.shares };
  return then.price === null ? t('splitPause.today.fill.nowNoPrice', params) : t('splitPause.today.fill.now', { ...params, price: price(then.price) });
}

function fillText(t: Translate, answer: Extract<TodayAnswerDto, { kind: 'fill' }>): string {
  const { voided, numerator, denominator } = answer;
  const fills = answer.fills.map((f) => `${t(`splitPause.side.${f.side}`)} ${f.shares} @ ${price(f.price)}`).join(', ');
  const parts = [t('splitPause.today.fill.head', { fills })];
  if (voided.length > 0) {
    parts.push(t('splitPause.today.fill.voided', { voided: voided.map((o) => orderText(t, o)).join(', ') }));
    const scaled = voided.flatMap((o) => (o.then === null ? [] : [thenText(t, o, o.then)]));
    if (numerator !== null && denominator !== null && scaled.length > 0) {
      parts.push(t('splitPause.today.fill.split', { ratio: t('splitPause.ratio', { num: numerator, den: denominator }), new: scaled.join('; ') }));
    }
  }
  parts.push(t('splitPause.today.fill.tail'));
  return parts.join(' ');
}

/** Null: there is nothing to say (a run that is not active, or orders that are off). */
function todayText(t: Translate, answer: TodayAnswerDto, ticker: string): string | null {
  if (answer.kind === 'sent') return t(answer.same ? 'splitPause.today.same' : 'splitPause.today.sent');
  if (answer.kind === 'fill') return fillText(t, answer);
  return answer.why === 'inactive' || answer.why === 'off' ? null : t(`splitPause.today.${answer.why}`, { ticker });
}

export function TodayAnswerNote({ answer, ticker }: { answer: TodayAnswerDto; ticker: string }) {
  const t = useT();
  const text = todayText(t, answer, ticker);
  return text === null ? null : (
    <p data-testid="todayAnswerNote" role="status" className="text-sm">
      {text}
    </p>
  );
}

/** A run that is still paused after the answer, and that no split paused, is one the owner paused himself: the note says so. */
export function RunSplitNote({ note, run }: { note: SplitNote | null; run: Pick<RunDto, 'ticker' | 'status' | 'pauseCause'> }) {
  const t = useT();
  if (note === null) return null;
  return (
    <div className="space-y-1">
      {'today' in note ? (
        <TodayAnswerNote answer={note.today} ticker={run.ticker} />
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
