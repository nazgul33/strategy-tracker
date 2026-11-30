// The words of an explanation step: its codes, dollar values and ppm rates become reading text before the catalog
// sentence `ib.explain.<code>` is filled in, so a person never sees a raw code or a ppm number.
import type { IbAssumedDayDto, IbDayKind, IbExplainStep, IbOrderKind, IbOrderType, IbRefSource, IbWarning } from '../../api.ib.types';
import type { Translate } from '../../errortext';
import { costPercentText, priceUsd } from '../../format';
import { IB_ORDER_KINDS } from './ibEntryText';
import { modeText, orderTypeText, ppmPercent, refSourceText, rowKindText, warningText } from './ibText';

type Param = string | number;

const USD_PARAMS = new Set([
  'avg', 'unit', 'cash', 'surplus', 'amount', 'net', 'star', 'price', 'low', 'high', 'top', 'bottom', 'floor', 'lastClose', 'exitAbove',
  'close', 'fillPrice',
]);

// Steps whose `kind` is the kind of an order (the orders table's words) and whose `side` is the side of one; every other `kind` is a day mode.
const ORDER_KIND_CODES = new Set(['assumed-fill', 'assumed-uncertain']);
const ASSUMED_FLAGS = new Set(['misfit', 'old-cycle', 'no-close', 'bad-log']);
const PERCENT_PARAMS = new Set(['cPpm', 'starPpm', 'pPpm']);

const WORD_KEYS: Record<string, Record<string, string>> = {
  reason: { t: 'ib.reason.t', cash: 'ib.reason.cash' },
  which: { first: 'ib.which.first', second: 'ib.which.second' },
  basis: { first: 'ib.basis.first', star: 'ib.basis.star', reverse: 'ib.basis.reverse' },
  budget: { unit: 'ib.budgetSource.unit', cash: 'ib.budgetSource.cash', 'quarter-cash': 'ib.budgetSource.quarterCash' },
};

/** `5131.20` → `$5,131.20`; an empty or unreadable value (a price that does not exist) → `—`. */
export function usdText(value: string): string {
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(value.trim());
  if (!m) return '—';
  return `${m[1]}$${m[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${m[3] ?? ''}`;
}

const word = (t: Translate, group: string, value: string): string => {
  const key = WORD_KEYS[group]?.[value];
  return key === undefined ? value : t(key);
};

function paramText(t: Translate, step: IbExplainStep, key: string, value: Param): Param {
  const text = String(value);
  if (ORDER_KIND_CODES.has(step.code)) {
    if (key === 'kind') return (IB_ORDER_KINDS as string[]).includes(text) ? rowKindText(t, text as IbOrderKind) : text;
    if (key === 'side') return text === 'sell' ? t('orderSideSell') : text === 'buy' ? t('orderSideBuy') : text;
  }
  if (key === 'kind') return text === 'reverse' ? t('ib.mode.reverseMode') : modeText(t, text as IbDayKind, 0);
  if (key === 'source') return step.code === 'ref' ? refSourceText(t, text as IbRefSource) : word(t, 'budget', text);
  if (key === 'type') return orderTypeText(t, text as IbOrderType);
  if (key === 'code') return warningText(t, text as IbWarning);
  if (key === 'reason' || key === 'which' || key === 'basis') return word(t, key, text);
  if (key === 'feePpm') return costPercentText(Number(value));
  if (PERCENT_PARAMS.has(key)) return `${ppmPercent(Number(value))}%`;
  if (key === 'closes') return text.split(', ').map(usdText).join(', ');
  if (key === 'price' && text === '' && step.code === 'reverse-sell') return t('ib.priceMoc');
  if (USD_PARAMS.has(key)) return usdText(text);
  return value;
}

/** The step's params as words, plus `starTerm` (`+ 18%` or `− 9.61%`) so the star price formula reads right below zero. */
export function explainParams(t: Translate, step: IbExplainStep): Record<string, Param> {
  const out: Record<string, Param> = {};
  for (const [key, value] of Object.entries(step.params)) out[key] = paramText(t, step, key, value);
  const star = step.params.starPpm;
  if (step.code === 'star' && typeof star === 'number') {
    out.starTerm = star < 0 ? `− ${ppmPercent(-star)}%` : `+ ${ppmPercent(star)}%`;
  }
  return out;
}

/**
 * The sentence of a step. A flagged assumed day reads as its date and the flag's text; an order without a price of its own
 * (market on close) and an uncertain order with no stored high have their own sentences.
 */
export function explainSentence(t: Translate, step: IbExplainStep): string {
  const { code, params } = step;
  if (code === 'assumed-day' && ASSUMED_FLAGS.has(String(params.flag))) return `${params.date}: ${t(`ib.assumed.flag.${params.flag}`)}`;
  let key = `ib.explain.${code}`;
  if (code === 'assumed-fill' && params.price === '') key += '-market';
  if (code === 'assumed-uncertain' && params.high === '') key += '-nohigh';
  return t(key, explainParams(t, step));
}

// A price of the day as the engine's steps write it: USD text with no sign or grouping, empty when there is none.
const plainUsd = (myriadths: string | null): string => (myriadths === null ? '' : priceUsd(myriadths).replace(/[$,]/g, ''));

/** The `assumed-day` step of a day of the plan, as the server writes it: the counts of its rows, none for a flagged day. */
export function assumedDayStep(day: IbAssumedDayDto): IbExplainStep {
  const rows = day.flag === null ? day.rows : [];
  const count = (outcome: string): number => rows.filter((r) => r.outcome === outcome).length;
  return {
    code: 'assumed-day',
    params: {
      date: day.date,
      close: plainUsd(day.close),
      high: plainUsd(day.high),
      filled: count('filled'),
      notFilled: count('not-filled'),
      uncertain: count('uncertain'),
      notPlaced: count('not-placed'),
      flag: day.flag ?? '',
    },
  };
}

/** An assumed day in one line, worded as the explanation's day step. */
export const assumedDaySentence = (t: Translate, day: IbAssumedDayDto): string => explainSentence(t, assumedDayStep(day));
