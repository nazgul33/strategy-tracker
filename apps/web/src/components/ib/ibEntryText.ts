// Pure IB text helpers of the fills, corrections, cycles and daily log panels.
import type { IbAssumedSplitDto, IbCorrectionDto, IbDayKind, IbLaterSplitDto, IbLogKind, IbOrderKind, IbSplitAnswerDto } from '../../api.ib.types';
import type { Translate } from '../../errortext';
import { centsUsd, isoDate, priceUsd, signedCentsUsd } from '../../format';
import { modeText, rowKindText } from './ibText';

/** The kinds an order can be tied to, in the order the select lists them. */
export const IB_ORDER_KINDS: IbOrderKind[] = ['main', 'average', 'ladder', 'quarter', 'take-profit', 'reverse-sell', 'reverse-buy'];

/** The order a fill was tied to, worded; a dash when none was chosen. */
export const fillKindText = (t: Translate, kind: string | null): string =>
  kind === null ? '—' : (IB_ORDER_KINDS as string[]).includes(kind) ? rowKindText(t, kind as IbOrderKind) : kind;

const LOG_KIND_KEY: Record<IbLogKind, string> = {
  morning: 'ib.logKind.morning',
  resend: 'ib.logKind.resend',
  provisional: 'ib.logKind.provisional',
  skipped: 'ib.logKind.skipped',
  paused: 'ib.logKind.paused',
  changed: 'ib.logKind.changed',
  cancelled: 'ib.logKind.cancelled',
};

export const logKindText = (t: Translate, kind: IbLogKind): string => t(LOG_KIND_KEY[kind]);

const CORRECTION_KIND_KEY: Record<IbCorrectionDto['kind'], string> = {
  split: 'ib.corrSplit',
  manual: 'ib.corrKindManual',
  cash: 'ib.corrCash',
  none: 'ib.splitCheck',
};

export const correctionKindText = (t: Translate, kind: IbCorrectionDto['kind']): string => t(CORRECTION_KIND_KEY[kind]);

/** A manual answer: the shares and average price, the cash of a fraction when it has some; with 0 shares there is no price to name. */
function manualText(t: Translate, shares: number | null, avgPrice: string | null, amountCents: number | null): string {
  const cash = amountCents === null ? null : centsUsd(amountCents);
  if (shares === 0) return cash === null ? t('ib.corrManualNoShares') : t('ib.corrManualCashOnly', { shares, cash });
  const price = priceUsd(avgPrice);
  return cash === null ? t('ib.corrManualSet', { shares: shares ?? '—', price }) : t('ib.corrManualCash', { shares: shares ?? '—', price, cash });
}

/** What a correction set: the ratio ("2 for 1", "1 for 4"), the shares and average price (and the cash of a fraction), the signed amount, or "no split". */
export function correctionSetText(t: Translate, c: IbCorrectionDto): string {
  switch (c.kind) {
    case 'split':
      return t('ib.corrRatio', { num: c.ratioNum ?? '—', den: c.ratioDen ?? '—' });
    case 'manual':
      return manualText(t, c.shares, c.avgPrice, c.amountCents);
    case 'cash':
      return signedCentsUsd(c.amountCents);
    case 'none':
      return t('ib.hold.noSplit');
  }
}

/** The answer of a 409 `ib-split-answer-exists`, read defensively; null when the body names none that can be worded. */
export function splitAnswerOf(body: Record<string, unknown>): IbSplitAnswerDto | null {
  const a = body.answer;
  if (a === null || typeof a !== 'object') return null;
  const answer = a as Partial<IbSplitAnswerDto>;
  if (typeof answer.id !== 'number' || typeof answer.effectiveOn !== 'string') return null;
  if (answer.kind !== 'split' && answer.kind !== 'manual' && answer.kind !== 'none') return null;
  return { ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, ...answer } as IbSplitAnswerDto;
}

/** The run's earlier answer, worded for the question whether to replace it. */
export function splitAnswerText(t: Translate, a: IbSplitAnswerDto): string {
  switch (a.kind) {
    case 'none':
      return t('ib.split.answerNone');
    case 'manual':
      return manualText(t, a.shares, a.avgPrice, a.amountCents);
    case 'split':
      return t('ib.split.answerSplit', { num: a.ratioNum ?? '—', den: a.ratioDen ?? '—' });
  }
}

/** One remark per split recorded after a cycle ended, oldest first. */
export function laterSplitTexts(t: Translate, splits: IbLaterSplitDto[]): string[] {
  return [...splits]
    .sort((a, b) => a.effectiveOn.localeCompare(b.effectiveOn))
    .map((s) => t(s.afterClose === true ? 'ib.laterSplitClosed' : 'ib.laterSplit', { num: s.ratioNum, den: s.ratioDen, date: isoDate(s.effectiveOn) }));
}

function assumedSplitKey(s: IbAssumedSplitDto): string {
  // A run that held shares and holds none after the split: they were rounded down to nothing.
  const emptied = s.sharesBefore > 0 && s.shares === 0;
  const flat = s.avg === null || s.avgBefore === null;
  if (s.source === 'owner') return emptied ? 'ib.splitAssumed.textOwnerEmptied' : flat ? 'ib.splitAssumed.textOwnerFlat' : 'ib.splitAssumed.textOwner';
  return emptied ? 'ib.splitAssumed.textEmptied' : flat ? 'ib.splitAssumed.textFlat' : 'ib.splitAssumed.text';
}

/** What an assumed split is and what it does to the run's figures; the shorter wording for a run that holds no shares. */
export const assumedSplitText = (t: Translate, s: IbAssumedSplitDto): string =>
  t(assumedSplitKey(s), {
    num: s.ratioNum,
    den: s.ratioDen,
    date: isoDate(s.effectiveOn),
    shares: s.shares,
    avg: priceUsd(s.avg),
    sharesBefore: s.sharesBefore,
    avgBefore: priceUsd(s.avgBefore),
  });

/** One line per assumed split, oldest first. `splits` is missing in a row logged before splits were assumed. */
export const assumedSplitTexts = (t: Translate, splits: IbAssumedSplitDto[] | undefined): string[] =>
  [...(splits ?? [])].sort((a, b) => a.effectiveOn.localeCompare(b.effectiveOn)).map((s) => assumedSplitText(t, s));

const FIELD_KEY: Record<string, string> = {
  kind: 'ib.field.kind',
  mode: 'ib.field.mode',
  reverseDay: 'ib.field.reverseDay',
  t: 'ib.colT',
  shares: 'ib.colShares',
  avg: 'ib.statAvg',
  cashCents: 'ib.colCash',
  starPrice: 'ib.statStarPrice',
  'ref.price': 'ib.statRef',
  lastClose: 'ib.colLastClose',
};

export const checkFieldText = (t: Translate, field: string): string => (FIELD_KEY[field] === undefined ? field : t(FIELD_KEY[field]));

/**
 * One side of a differing field, by the field: cents as money, myriadth strings as prices, the day kind and the mode as
 * words. An empty string means "none" and shows a dash. `reverseDay` words the day number of a reverse day.
 */
export function checkValueText(t: Translate, field: string, value: string, reverseDay: number): string {
  if (value === '') return '—';
  switch (field) {
    case 'kind':
      return modeText(t, value as IbDayKind, reverseDay);
    case 'mode':
      return t(value === 'reverse' ? 'ib.mode.reverseMode' : 'ib.mode.normalMode');
    case 'cashCents':
      return centsUsd(Number(value));
    case 'avg':
    case 'starPrice':
    case 'ref.price':
    case 'lastClose':
      return priceUsd(value);
    default:
      return value;
  }
}
