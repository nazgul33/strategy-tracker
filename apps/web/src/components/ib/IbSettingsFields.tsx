// The settings fields an Infinite Buying run and an Infinite Buying simulation share: the pool, the split count, the shaping settings and the fee rate.
// They render as cells of the caller's two-column grid.
import type { IbSettingsDto, IbSplits, IbTakeProfitType } from '../../api.ib.types';
import { centsToUsdText } from '../../format';
import { useT } from '../../i18n';
import { limitDecimals } from '../../usd';
import { Field, Input, Select } from '../ui';
import { IB_DEFAULT_SETTINGS_TEXT, defaultPercentText, ppmInputText, type IbSettingsText } from './ibText';
import { ReverseAboveField } from './ReverseAboveField';
import { ReverseOnPriceField } from './ReverseOnPriceField';
import { reverseInputText } from './reverseText';

const SPLITS: IbSplits[] = [20, 30, 40];
const TAKE_PROFIT_TYPES: IbTakeProfitType[] = ['normal', 'loc'];

/** The fields as the inputs hold them; a null volatility or take-profit follows the ticker (20 for SOXL, 15 otherwise) until it is edited. */
export interface IbSettingsFormState {
  pool: string;
  splits: IbSplits;
  volatility: string | null;
  takeProfit: string | null;
  takeProfitType: IbTakeProfitType;
  acceptance: string;
  firstBig: string;
  midBig: string;
  ladderCover: string;
  ladderRows: string;
  compounding: boolean;
  reverseAbove: string;
  reverseOnPrice: boolean;
}

export const IB_SETTINGS_FORM_START: IbSettingsFormState = {
  ...IB_DEFAULT_SETTINGS_TEXT,
  reverseOnPrice: false,
  volatility: null,
  takeProfit: null,
};

/** The text `parseIbSettingsText` reads, the two followed percentages resolved for the ticker. */
export function settingsTextOf(s: IbSettingsFormState, ticker: string): IbSettingsText {
  const follow = defaultPercentText(ticker);
  return { ...s, volatility: s.volatility ?? follow, takeProfit: s.takeProfit ?? follow };
}

/** A stored run's or simulation's settings as input texts: percents exact to four decimals, the pool in dollars. */
export function formStateOf(s: IbSettingsDto): IbSettingsFormState {
  return {
    pool: centsToUsdText(s.poolCents),
    splits: s.splits,
    volatility: ppmInputText(s.volatilityPpm),
    takeProfit: ppmInputText(s.takeProfitPpm),
    takeProfitType: s.takeProfitType,
    acceptance: ppmInputText(s.acceptancePpm),
    firstBig: ppmInputText(s.firstBigPpm),
    midBig: ppmInputText(s.midBigPpm),
    ladderCover: ppmInputText(s.ladderCoverPpm),
    ladderRows: String(s.ladderMaxRows),
    compounding: s.compounding,
    reverseAbove: reverseInputText(s.reverseAboveTenths),
    reverseOnPrice: s.reverseOnPrice === true,
  };
}

export function IbSettingsFields({
  ticker,
  value,
  onChange,
  cost,
  onCost,
  costLoadFailed,
}: {
  ticker: string;
  value: IbSettingsFormState;
  onChange: (v: IbSettingsFormState) => void;
  cost: string;
  onCost: (v: string) => void;
  costLoadFailed: boolean;
}) {
  const t = useT();
  const text = settingsTextOf(value, ticker);
  const set = <K extends keyof IbSettingsFormState>(key: K, v: IbSettingsFormState[K]) => onChange({ ...value, [key]: v });

  return (
    <>
      <Field label={t('ib.poolLabel')} hint={t('ib.poolHint')}>
        <Input data-testid="ibPoolInput" value={value.pool} onChange={(e) => set('pool', limitDecimals(e.target.value, value.pool))} inputMode="decimal" placeholder="10000" />
      </Field>
      <Field label={t('ib.splitsLabel')} hint={t('ib.splitsHint')}>
        <Select data-testid="ibSplitsSelect" value={value.splits} onChange={(e) => set('splits', Number(e.target.value) as IbSplits)}>
          {SPLITS.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </Select>
      </Field>
      <ReverseAboveField value={value.reverseAbove} onChange={(v) => set('reverseAbove', v)} splits={value.splits} />
      <ReverseOnPriceField checked={value.reverseOnPrice} onChange={(v) => set('reverseOnPrice', v)} />
      <Field label={t('ib.volatilityLabel')} hint={t('ib.volatilityHint')}>
        <Input
          data-testid="ibVolatilityInput"
          value={text.volatility}
          onChange={(e) => set('volatility', e.target.value)}
          inputMode="decimal"
        />
      </Field>
      <Field label={t('ib.takeProfitLabel')} hint={t('ib.takeProfitHint')}>
        <Input
          data-testid="ibTakeProfitInput"
          value={text.takeProfit}
          onChange={(e) => set('takeProfit', e.target.value)}
          inputMode="decimal"
        />
      </Field>
      <Field label={t('ib.takeProfitTypeLabel')} hint={t('ib.takeProfitTypeHint')}>
        <Select
          data-testid="ibTakeProfitTypeSelect"
          value={value.takeProfitType}
          onChange={(e) => set('takeProfitType', e.target.value as IbTakeProfitType)}
        >
          {TAKE_PROFIT_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(type === 'loc' ? 'ib.takeProfitTypeLoc' : 'ib.takeProfitTypeNormal')}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('ib.acceptanceLabel')} hint={t('ib.acceptanceHint')}>
        <Input
          data-testid="ibAcceptanceInput"
          value={value.acceptance}
          onChange={(e) => set('acceptance', e.target.value)}
          inputMode="decimal"
        />
      </Field>
      <Field label={t('ib.firstBigLabel')} hint={t('ib.firstBigHint')}>
        <Input data-testid="ibFirstBigInput" value={value.firstBig} onChange={(e) => set('firstBig', e.target.value)} inputMode="decimal" />
      </Field>
      <Field label={t('ib.midBigLabel')} hint={t('ib.midBigHint')}>
        <Input data-testid="ibMidBigInput" value={value.midBig} onChange={(e) => set('midBig', e.target.value)} inputMode="decimal" />
      </Field>
      <Field label={t('ib.ladderCoverLabel')} hint={t('ib.ladderCoverHint')}>
        <Input
          data-testid="ibLadderCoverInput"
          value={value.ladderCover}
          onChange={(e) => set('ladderCover', e.target.value)}
          inputMode="decimal"
        />
      </Field>
      <Field label={t('ib.ladderRowsLabel')} hint={t('ib.ladderRowsHint')}>
        <Input
          data-testid="ibLadderRowsInput"
          value={value.ladderRows}
          onChange={(e) => set('ladderRows', e.target.value)}
          inputMode="numeric"
        />
      </Field>
      <div>
        <Field label={t('runCostPpm')} hint={t('runForm.costHint')}>
          <Input data-testid="ibCostInput" value={cost} onChange={(e) => onCost(e.target.value)} inputMode="decimal" placeholder="0.070" />
        </Field>
        <span data-testid="ibCostDefaultFailed" role="status" className="mt-1 block text-[11px] text-warning">
          {costLoadFailed ? t('costDefaultFailed') : ''}
        </span>
      </div>
      <div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            data-testid="ibCompoundingInput"
            checked={value.compounding}
            onChange={(e) => set('compounding', e.target.checked)}
            className="h-3.5 w-3.5 accent-primary"
          />
          {t('ib.compoundingLabel')}
        </label>
        <span className="mt-1 block text-[11px] leading-snug text-muted-foreground">{t('ib.compoundingHint')}</span>
      </div>
    </>
  );
}
