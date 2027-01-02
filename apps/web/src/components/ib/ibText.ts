// Pure IB text helpers shared by the create form, the runs list and the run page.
import type { IbOrdersAnswer } from '../../api.ib.assumed.types';
import type {
  IbBlocked,
  IbDayKind,
  IbOrderDto,
  IbOrderKind,
  IbOrderType,
  IbRefSource,
  IbRemark,
  IbRunDetailDto,
  IbSettingsDto,
  IbSplits,
  IbTakeProfitType,
  IbWarning,
} from '../../api.ib.types';
import type { Translate } from '../../errortext';
import { usdToCents } from '../../usd';
import { parseReverseText, reverseFitsSplits } from './reverseText';

export const IB_TICKER_RE = /^[A-Za-z.]{1,10}$/;
export const IB_MAX_NAME = 128;
const INT32_MAX = 2_147_483_647;

const DAY_KIND_KEY: Record<Exclude<IbDayKind, 'reverse'>, string> = {
  'first-buy': 'ib.mode.firstBuy',
  'first-half': 'ib.mode.firstHalf',
  'second-half': 'ib.mode.secondHalf',
  held: 'ib.mode.held',
  'cycle-ended': 'ib.mode.cycleEnded',
};

const ORDER_TYPE_KEY: Record<IbOrderType, string> = {
  loc: 'ib.type.loc',
  moc: 'ib.type.moc',
  limit: 'ib.type.limit',
};

const ROW_KIND_KEY: Record<IbOrderKind, string> = {
  main: 'ib.rowKind.main',
  average: 'ib.rowKind.average',
  ladder: 'ib.rowKind.ladder',
  quarter: 'ib.rowKind.quarter',
  'take-profit': 'ib.rowKind.takeProfit',
  'reverse-sell': 'ib.rowKind.reverseSell',
  'reverse-buy': 'ib.rowKind.reverseBuy',
};

const REMARK_KEY: Record<IbRemark, string> = {
  'above-range': 'ib.remark.aboveRange',
  'below-range': 'ib.remark.belowRange',
  'forced-minimum': 'ib.remark.forcedMinimum',
  'big-number': 'ib.remark.bigNumber',
};

const WARNING_KEY: Record<IbWarning, string> = {
  'forced-minimum': 'ib.warning.forcedMinimum',
  'no-cash': 'ib.warning.noCash',
  'ref-fallback': 'ib.warning.refFallback',
  'missing-close': 'ib.warning.missingClose',
  'short-closes': 'ib.warning.shortCloses',
  'gap-closes': 'ib.warning.gapCloses',
};

const REF_SOURCE_KEY: Record<IbRefSource, string> = {
  premarket: 'ib.refSource.premarket',
  'last-close': 'ib.refSource.lastClose',
  'provisional-close': 'ib.refSource.provisionalClose',
  'premarket-1h': 'ib.refSource.premarket1h',
  regular: 'ib.refSource.regular',
};

/** The day's mode in words: first buy, first half, second half, "Reverse day N", paused, cycle ended. */
export function modeText(t: Translate, kind: IbDayKind, reverseDay: number): string {
  return kind === 'reverse' ? t('ib.mode.reverse', { day: reverseDay }) : t(DAY_KIND_KEY[kind]);
}

const BLOCKED_KEY: Record<IbBlocked, string> = {
  paused: 'ib.blocked.paused',
  cancelled: 'ib.blocked.cancelled',
  'split-pending': 'ib.blocked.splitPending',
  'split-expected': 'ib.blocked.splitExpected',
  'split-merge': 'ib.blocked.splitMerge',
  'split-books': 'ib.blocked.splitBooks',
  'split-jump': 'ib.blocked.splitJump',
  'price-old-terms': 'ib.blocked.priceOldTerms',
  'no-close': 'ib.blocked.noClose',
  'no-funds': 'ib.blocked.noFunds',
  unsettled: 'ib.blocked.unsettled',
  'no-price': 'ib.blocked.noPrice',
};

/** `waitingClose`: the day an `unsettled` plan waits the close of (only); its text names that day. */
export const blockedText = (t: Translate, blocked: IbBlocked, waitingClose: string | null = null): string =>
  blocked === 'unsettled' && waitingClose !== null ? t('ib.blocked.unsettledClose', { day: waitingClose }) : t(BLOCKED_KEY[blocked]);
export const orderTypeText = (t: Translate, type: IbOrderType): string => t(ORDER_TYPE_KEY[type]);
export const rowKindText = (t: Translate, kind: IbOrderKind): string => t(ROW_KIND_KEY[kind]);
export const remarkText = (t: Translate, remark: IbRemark): string => t(REMARK_KEY[remark]);
export const warningText = (t: Translate, code: IbWarning): string => t(WARNING_KEY[code]);
export const refSourceText = (t: Translate, source: IbRefSource): string => t(REF_SOURCE_KEY[source]);

/** Display text for a ppm percent, rounded half up to two decimals: 150_000 → `15`, 186_667 → `18.67`. Integer maths only. */
export function ppmPercent(ppm: number): string {
  const hundredths = Math.floor((Math.abs(ppm) + 50) / 100);
  const whole = Math.floor(hundredths / 100);
  const frac = String(hundredths % 100).padStart(2, '0').replace(/0+$/, '');
  const text = frac === '' ? String(whole) : `${whole}.${frac}`;
  return ppm < 0 && text !== '0' ? `-${text}` : text;
}

/** Percent text with at most four decimals → integer ppm (`18.67` → 186_700); null when malformed. The caller checks the range. */
export function percentPpm(text: string): number | null {
  const m = /^(\d{1,9})(?:\.(\d{1,4}))?$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 10_000 + Number((m[2] ?? '').padEnd(4, '0'));
}

/** The exact percent a settings field holds, up to four decimals: 123_456 → `12.3456`, 150_000 → `15`. */
export function ppmInputText(ppm: number): string {
  const frac = String(ppm % 10_000).padStart(4, '0').replace(/0+$/, '');
  const whole = Math.floor(ppm / 10_000);
  return frac === '' ? String(whole) : `${whole}.${frac}`;
}

/** The accepted volatility range and the take-profit follow the ticker: 20 for SOXL, 15 otherwise. */
export function defaultPercentText(ticker: string): string {
  return ticker.trim().toUpperCase() === 'SOXL' ? '20' : '15';
}

export interface IbSettingsText {
  pool: string;
  splits: IbSplits;
  volatility: string;
  takeProfit: string;
  takeProfitType: IbTakeProfitType;
  acceptance: string;
  firstBig: string;
  midBig: string;
  ladderCover: string;
  ladderRows: string;
  compounding: boolean;
  /** The reverse-mode threshold as typed (one decimal); empty: splits − 1. */
  reverseAbove: string;
  /** The price trigger box; absent: off. */
  reverseOnPrice?: boolean;
}

/** The form's starting text; the two percentages come from `defaultPercentText`, the pool is typed. */
export const IB_DEFAULT_SETTINGS_TEXT: IbSettingsText = {
  pool: '',
  splits: 40,
  volatility: '15',
  takeProfit: '15',
  takeProfitType: 'normal',
  acceptance: '30',
  firstBig: '10',
  midBig: '15',
  ladderCover: '30',
  ladderRows: '30',
  compounding: false,
  reverseAbove: '',
};

type Range = { min: number; max: number };

/** A percent field → ppm within `range` (ppm), or null. */
function inRange(text: string, { min, max }: Range): number | null {
  const ppm = percentPpm(text);
  return ppm === null || ppm < min || ppm > max ? null : ppm;
}

/** The client checks of the settings fields, in form order, mirroring the server's ranges; stops at the first failure. */
export function parseIbSettingsText(s: IbSettingsText): { settings: IbSettingsDto } | { errorKey: string } {
  const poolCents = usdToCents(s.pool);
  if (poolCents === null || poolCents < s.splits || poolCents > INT32_MAX) return { errorKey: 'ib.invalidPool' };
  const volatilityPpm = inRange(s.volatility, { min: 1, max: 999_999 });
  if (volatilityPpm === null) return { errorKey: 'ib.invalidVolatility' };
  const takeProfitPpm = inRange(s.takeProfit, { min: 1, max: 5_000_000 });
  if (takeProfitPpm === null) return { errorKey: 'ib.invalidTakeProfit' };
  const acceptancePpm = inRange(s.acceptance, { min: 1, max: 999_999 });
  if (acceptancePpm === null) return { errorKey: 'ib.invalidAcceptance' };
  const firstBigPpm = percentPpm(s.firstBig);
  if (firstBigPpm === null) return { errorKey: 'ib.invalidFirstBig' };
  const midBigPpm = percentPpm(s.midBig);
  if (midBigPpm === null) return { errorKey: 'ib.invalidMidBig' };
  if (firstBigPpm > acceptancePpm || midBigPpm > acceptancePpm) return { errorKey: 'ib.invalidBigAboveAcceptance' };
  const ladderCoverPpm = inRange(s.ladderCover, { min: 1, max: 999_999 });
  if (ladderCoverPpm === null) return { errorKey: 'ib.invalidLadderCover' };
  const rowsText = s.ladderRows.trim();
  const ladderMaxRows = Number(rowsText);
  if (!/^\d+$/.test(rowsText) || ladderMaxRows > 30) return { errorKey: 'ib.invalidLadderRows' };
  const reverseAboveTenths = parseReverseText(s.reverseAbove);
  if (reverseAboveTenths === 'invalid' || (reverseAboveTenths !== null && !reverseFitsSplits(reverseAboveTenths, s.splits))) {
    return { errorKey: 'ib.invalidReverseAbove' };
  }
  return {
    settings: {
      splits: s.splits,
      poolCents,
      volatilityPpm,
      takeProfitPpm,
      takeProfitType: s.takeProfitType,
      acceptancePpm,
      firstBigPpm,
      midBigPpm,
      ladderCoverPpm,
      ladderMaxRows,
      compounding: s.compounding,
      ...(reverseAboveTenths === null ? {} : { reverseAboveTenths }),
      ...(s.reverseOnPrice === true ? { reverseOnPrice: true } : {}),
    },
  };
}

/** The orders fixed for the plan's day, close part before limit part; null with nothing fixed, and when a part cannot be read. */
export function fixedOrders({ fixed }: Pick<IbRunDetailDto, 'fixed'>): IbOrderDto[] | null {
  const parts = fixed?.parts ?? [];
  if (parts.length === 0 || parts.some((p) => p.orders === null)) return null;
  return (['close', 'limit'] as const).flatMap((name) => parts.find((p) => p.part === name)?.orders ?? []);
}

/** null when the write did nothing about today's orders. */
export const ordersAnswerText = (t: Translate, answer: IbOrdersAnswer): string | null =>
  answer === null ? null : t(answer === 'sent' ? 'ib.assumed.resultSent' : 'ib.assumed.resultDiffer');
