import { describe, expect, it } from 'bun:test';

import type { IbDayKind, IbOrderKind, IbOrderType, IbRefSource, IbRemark, IbWarning } from '../../api.ib.types';
import { lookup, type Lang } from '../../i18n/catalog';
import { IB_ORDERS } from '../../testing/ib';
import { ibFixed, ibPart } from '../../testing/ibOrdersPanel';
import {
  IB_DEFAULT_SETTINGS_TEXT,
  defaultPercentText,
  fixedOrders,
  modeText,
  orderTypeText,
  parseIbSettingsText,
  percentPpm,
  ppmInputText,
  ppmPercent,
  refSourceText,
  remarkText,
  rowKindText,
  warningText,
} from './ibText';

const tr = (lang: Lang) => (key: string, params?: Record<string, string | number>) => lookup(lang, key, params);
const en = tr('en');
const ko = tr('ko');

describe('fixedOrders', () => {
  const [close, limit] = [IB_ORDERS.slice(0, 6), IB_ORDERS.slice(6)];

  it('lists the close part before the limit part, whatever order the parts come in', () => {
    expect(fixedOrders({ fixed: ibFixed({ parts: [ibPart('limit', limit), ibPart('close', close)] }) })).toEqual(IB_ORDERS);
    expect(fixedOrders({ fixed: ibFixed({ parts: [ibPart('limit', limit)] }) })).toEqual(limit);
    expect(fixedOrders({ fixed: ibFixed({ parts: [ibPart('close', [])] }) })).toEqual([]);
  });

  it('is null with nothing fixed and with a part that cannot be read', () => {
    expect(fixedOrders({ fixed: null })).toBeNull();
    expect(fixedOrders({ fixed: ibFixed({ parts: [], cancelled: { cause: 'pause' } }) })).toBeNull();
    expect(fixedOrders({ fixed: ibFixed({ parts: [ibPart('limit', limit), ibPart('close', null)] }) })).toBeNull();
  });
});

describe('ppmPercent', () => {
  it('writes ppm as a percent with at most two decimals', () => {
    expect(ppmPercent(150_000)).toBe('15');
    expect(ppmPercent(186_667)).toBe('18.67');
    expect(ppmPercent(700)).toBe('0.07');
    expect(ppmPercent(125_000)).toBe('12.5');
    expect(ppmPercent(0)).toBe('0');
    expect(ppmPercent(1_000_000)).toBe('100');
  });

  it('writes a negative ppm with the sign in front and the magnitude rounded half up', () => {
    expect(ppmPercent(-186_667)).toBe('-18.67');
    expect(ppmPercent(-96_075)).toBe('-9.61');
    expect(ppmPercent(-150_000)).toBe('-15');
    expect(ppmPercent(-125_000)).toBe('-12.5');
    expect(ppmPercent(-50)).toBe('-0.01');
    expect(ppmPercent(-49)).toBe('0');
    expect(ppmPercent(-0)).toBe('0');
  });

  it('rounds half up on the third decimal', () => {
    expect(ppmPercent(186_650)).toBe('18.67');
    expect(ppmPercent(186_649)).toBe('18.66');
    expect(ppmPercent(49)).toBe('0');
    expect(ppmPercent(50)).toBe('0.01');
  });
});

describe('percentPpm', () => {
  it('converts percent text with integer maths', () => {
    expect(percentPpm('18.67')).toBe(186_700);
    expect(percentPpm('15')).toBe(150_000);
    expect(percentPpm('0.07')).toBe(700);
    expect(percentPpm('0.0001')).toBe(1);
    expect(percentPpm('0')).toBe(0);
    expect(percentPpm(' 12.5 ')).toBe(125_000);
    expect(percentPpm('500')).toBe(5_000_000);
  });

  it('is null for text that is not a percent with at most four decimals', () => {
    for (const bad of ['', ' ', 'abc', '-1', '+1', '1.', '.5', '1.23456', '1,5', '1e2', '1.2.3', '15%']) {
      expect(percentPpm(bad)).toBeNull();
    }
  });

  it('is the inverse of ppmPercent for values with at most two decimals', () => {
    for (const ppm of [150_000, 186_700, 700, 125_000, 0]) expect(percentPpm(ppmPercent(ppm))).toBe(ppm);
  });
});

describe('ppmInputText', () => {
  it('writes ppm as the exact percent a settings field holds, up to four decimals', () => {
    expect(ppmInputText(150_000)).toBe('15');
    expect(ppmInputText(123_456)).toBe('12.3456');
    expect(ppmInputText(186_700)).toBe('18.67');
    expect(ppmInputText(100)).toBe('0.01');
    expect(ppmInputText(1)).toBe('0.0001');
    expect(ppmInputText(0)).toBe('0');
    expect(ppmInputText(5_000_000)).toBe('500');
  });

  it('is the inverse of percentPpm', () => {
    for (const ppm of [150_000, 123_456, 1, 999_999, 0, 5_000_000]) expect(percentPpm(ppmInputText(ppm))).toBe(ppm);
  });
});

describe('defaultPercentText', () => {
  it('is 20 for SOXL in any case and 15 otherwise', () => {
    expect(defaultPercentText('SOXL')).toBe('20');
    expect(defaultPercentText(' soxl ')).toBe('20');
    expect(defaultPercentText('TQQQ')).toBe('15');
    expect(defaultPercentText('')).toBe('15');
  });
});

describe('labels', () => {
  const DAY_KINDS: IbDayKind[] = ['first-buy', 'first-half', 'second-half', 'reverse', 'held', 'cycle-ended'];
  const ORDER_TYPES: IbOrderType[] = ['loc', 'moc', 'limit'];
  const ORDER_KINDS: IbOrderKind[] = ['main', 'average', 'ladder', 'quarter', 'take-profit', 'reverse-sell', 'reverse-buy'];
  const REMARKS: IbRemark[] = ['above-range', 'below-range', 'forced-minimum', 'big-number'];
  const WARNINGS: IbWarning[] = ['forced-minimum', 'no-cash', 'ref-fallback', 'missing-close', 'short-closes', 'gap-closes'];
  const SOURCES: IbRefSource[] = ['premarket', 'last-close', 'provisional-close', 'premarket-1h', 'regular'];

  type Label = (t: typeof en, value: never) => string;
  const CASES: [string, string[], Label][] = [
    ['order types', ORDER_TYPES, orderTypeText],
    ['row kinds', ORDER_KINDS, rowKindText],
    ['remarks', REMARKS, remarkText],
    ['warnings', WARNINGS, warningText],
    ['reference sources', SOURCES, refSourceText],
  ];

  it.each(CASES)('every one of the %s has its own label in en and ko', (_name, values, fn) => {
    const enLabels = values.map((v) => fn(en, v as never));
    const koLabels = values.map((v) => fn(ko, v as never));
    for (const label of [...enLabels, ...koLabels]) {
      expect(label).not.toBe('');
      expect(label).not.toMatch(/^ib\./);
    }
    expect(new Set(enLabels).size).toBe(values.length);
    expect(new Set(koLabels).size).toBe(values.length);
  });

  it('words the day kinds, with the reverse day number', () => {
    expect(DAY_KINDS.map((k) => modeText(en, k, 0))).toEqual([
      'First buy',
      'First half',
      'Second half',
      'Reverse day 0',
      'Paused',
      'Cycle ended',
    ]);
    expect(modeText(en, 'reverse', 2)).toBe('Reverse day 2');
    expect(modeText(ko, 'reverse', 2)).toBe('리버스 2일째');
    expect(new Set(DAY_KINDS.map((k) => modeText(ko, k, 3))).size).toBe(DAY_KINDS.length);
    for (const k of DAY_KINDS) expect(modeText(ko, k, 3)).not.toBe(modeText(en, k, 3));
  });

  it('words every order kind, including the reverse buy a big number can keep', () => {
    expect(rowKindText(en, 'main')).toBe('Main buy');
    expect(rowKindText(en, 'reverse-buy')).toBe('Reverse buy');
    expect(rowKindText(ko, 'reverse-buy')).toBe('리버스 매수');
  });

  it('words the order types and the reference sources', () => {
    expect(orderTypeText(en, 'loc')).toBe('Limit on close (LOC)');
    expect(orderTypeText(en, 'moc')).toBe('Market on close (MOC)');
    expect(orderTypeText(en, 'limit')).toBe('Limit order');
    expect(refSourceText(en, 'premarket')).toBe('pre-market price');
    expect(refSourceText(en, 'provisional-close')).toBe('last close (provisional)');
    expect(refSourceText(ko, 'premarket')).toBe('프리마켓 가격');
  });
});

describe('parseIbSettingsText', () => {
  const base = { ...IB_DEFAULT_SETTINGS_TEXT, pool: '10000', volatility: '15', takeProfit: '15' };

  it('converts the defaults', () => {
    expect(parseIbSettingsText(base)).toEqual({
      settings: {
        splits: 40,
        poolCents: 1_000_000,
        volatilityPpm: 150_000,
        takeProfitPpm: 150_000,
        takeProfitType: 'normal',
        acceptancePpm: 300_000,
        firstBigPpm: 100_000,
        midBigPpm: 150_000,
        ladderCoverPpm: 300_000,
        ladderMaxRows: 30,
        compounding: false,
      },
    });
  });

  const CHECKS: [label: string, over: Partial<typeof base>, key: string][] = [
    ['blank pool', { pool: '' }, 'ib.invalidPool'],
    ['zero pool', { pool: '0' }, 'ib.invalidPool'],
    ['text pool', { pool: 'abc' }, 'ib.invalidPool'],
    ['pool below one cent a split', { pool: '0.39' }, 'ib.invalidPool'],
    ['pool above the 32-bit cents', { pool: '21474836.48' }, 'ib.invalidPool'],
    ['volatility 0', { volatility: '0' }, 'ib.invalidVolatility'],
    ['volatility 100', { volatility: '100' }, 'ib.invalidVolatility'],
    ['volatility text', { volatility: 'x' }, 'ib.invalidVolatility'],
    ['take-profit 0', { takeProfit: '0' }, 'ib.invalidTakeProfit'],
    ['take-profit text', { takeProfit: 'x' }, 'ib.invalidTakeProfit'],
    ['take-profit above 500', { takeProfit: '500.0001' }, 'ib.invalidTakeProfit'],
    ['acceptance 0', { acceptance: '0' }, 'ib.invalidAcceptance'],
    ['acceptance 100', { acceptance: '100' }, 'ib.invalidAcceptance'],
    ['first big number text', { firstBig: '' }, 'ib.invalidFirstBig'],
    ['mid big number text', { midBig: 'x' }, 'ib.invalidMidBig'],
    ['first big number above the acceptance range', { firstBig: '30.0001' }, 'ib.invalidBigAboveAcceptance'],
    ['mid big number above the acceptance range', { midBig: '31' }, 'ib.invalidBigAboveAcceptance'],
    ['cover 0', { ladderCover: '0' }, 'ib.invalidLadderCover'],
    ['cover 100', { ladderCover: '100' }, 'ib.invalidLadderCover'],
    ['rows 31', { ladderRows: '31' }, 'ib.invalidLadderRows'],
    ['rows 2.5', { ladderRows: '2.5' }, 'ib.invalidLadderRows'],
    ['rows -1', { ladderRows: '-1' }, 'ib.invalidLadderRows'],
    ['blank rows', { ladderRows: '' }, 'ib.invalidLadderRows'],
  ];

  it.each(CHECKS)('refuses %s', (_label, over, errorKey) => {
    expect(parseIbSettingsText({ ...base, ...over })).toEqual({ errorKey });
  });

  it('accepts the exact minimum of a percent field', () => {
    const r = parseIbSettingsText({ ...base, volatility: '0.0001', takeProfit: '0.0001', ladderCover: '0.0001' });
    expect(r).toMatchObject({ settings: { volatilityPpm: 1, takeProfitPpm: 1, ladderCoverPpm: 1 } });
  });

  it('accepts the edges: big numbers equal to the acceptance range, 0 rows, 0 big numbers', () => {
    const r = parseIbSettingsText({ ...base, firstBig: '30', midBig: '30', ladderRows: '0' });
    expect(r).toMatchObject({ settings: { firstBigPpm: 300_000, midBigPpm: 300_000, ladderMaxRows: 0 } });
    const zero = parseIbSettingsText({ ...base, firstBig: '0', midBig: '0', ladderRows: '30', takeProfit: '500' });
    expect(zero).toMatchObject({ settings: { firstBigPpm: 0, midBigPpm: 0, ladderMaxRows: 30, takeProfitPpm: 5_000_000 } });
  });

  it('adds the reverse threshold in tenths only when the field is not empty', () => {
    const with20 = { ...base, splits: 20 as const };
    expect(parseIbSettingsText({ ...with20, reverseAbove: '17.4' })).toMatchObject({ settings: { reverseAboveTenths: 174 } });
    expect(parseIbSettingsText({ ...with20, reverseAbove: '10' })).toMatchObject({ settings: { reverseAboveTenths: 100 } });
    const empty = parseIbSettingsText(with20);
    expect('settings' in empty && 'reverseAboveTenths' in empty.settings).toBe(false);
  });

  it('adds reverseOnPrice: true only when the box is ticked', () => {
    const on = parseIbSettingsText({ ...base, reverseOnPrice: true });
    expect(on).toMatchObject({ settings: { reverseOnPrice: true } });
    for (const text of [base, { ...base, reverseOnPrice: false }]) {
      const off = parseIbSettingsText(text);
      expect('settings' in off && 'reverseOnPrice' in off.settings).toBe(false);
    }
  });

  it('refuses a reverse threshold that is malformed or outside half the splits to below the splits, after the ladder rows', () => {
    const with20 = { ...base, splits: 20 as const };
    for (const text of ['20', '9.9', '17.55', 'abc', '-1']) {
      expect(parseIbSettingsText({ ...with20, reverseAbove: text })).toEqual({ errorKey: 'ib.invalidReverseAbove' });
    }
    expect(parseIbSettingsText({ ...base, reverseAbove: '17.4' })).toEqual({ errorKey: 'ib.invalidReverseAbove' });
    expect(parseIbSettingsText({ ...with20, ladderRows: '31', reverseAbove: 'x' })).toEqual({ errorKey: 'ib.invalidLadderRows' });
  });

  it('reports the first failing field in form order', () => {
    expect(parseIbSettingsText({ ...base, pool: '', volatility: 'x' })).toEqual({ errorKey: 'ib.invalidPool' });
    expect(parseIbSettingsText({ ...base, volatility: 'x', takeProfit: 'x' })).toEqual({ errorKey: 'ib.invalidVolatility' });
  });
});
