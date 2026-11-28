// "New IB run" dialog: the pool, the split count and the shaping settings of an Infinite Buying run.
import { useState } from 'react';

import { ibApi } from '../../api.ib';
import type { IbSplits, IbTakeProfitType } from '../../api.ib.types';
import { errorText } from '../../errortext';
import { isPercentText, percentTextToPpm } from '../../gaps';
import { useT } from '../../i18n';
import { useDefaultCostText } from '../hooks';
import { Button, Field, Input, Select } from '../ui';
import { IB_DEFAULT_SETTINGS_TEXT, IB_MAX_NAME, IB_TICKER_RE, defaultPercentText, parseIbSettingsText } from './ibText';

const SPLITS: IbSplits[] = [20, 30, 40];
const TAKE_PROFIT_TYPES: IbTakeProfitType[] = ['normal', 'loc'];

export function IbCreateForm({
  onCreated,
  onCancel,
  onRunCreated,
}: {
  onCreated: (id: number) => void;
  onCancel: () => void;
  /** Called once the server has created the run, before the dialog is closed. */
  onRunCreated?: (id: number) => void;
}) {
  const t = useT();
  const [name, setName] = useState('');
  const [ticker, setTicker] = useState('');
  const [pool, setPool] = useState('');
  const [splits, setSplits] = useState<IbSplits>(IB_DEFAULT_SETTINGS_TEXT.splits);
  // null = the percentage follows the ticker (20 for SOXL, 15 otherwise); any edit pins it.
  const [volatilityText, setVolatilityText] = useState<string | null>(null);
  const [takeProfitText, setTakeProfitText] = useState<string | null>(null);
  const [takeProfitType, setTakeProfitType] = useState<IbTakeProfitType>(IB_DEFAULT_SETTINGS_TEXT.takeProfitType);
  const [acceptance, setAcceptance] = useState(IB_DEFAULT_SETTINGS_TEXT.acceptance);
  const [firstBig, setFirstBig] = useState(IB_DEFAULT_SETTINGS_TEXT.firstBig);
  const [midBig, setMidBig] = useState(IB_DEFAULT_SETTINGS_TEXT.midBig);
  const [ladderCover, setLadderCover] = useState(IB_DEFAULT_SETTINGS_TEXT.ladderCover);
  const [ladderRows, setLadderRows] = useState(IB_DEFAULT_SETTINGS_TEXT.ladderRows);
  const [compounding, setCompounding] = useState(IB_DEFAULT_SETTINGS_TEXT.compounding);
  const [cost, setCost, costLoadFailed] = useDefaultCostText();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [createdId, setCreatedId] = useState<number | null>(null);

  const followText = defaultPercentText(ticker);
  const volatility = volatilityText ?? followText;
  const takeProfit = takeProfitText ?? followText;

  const fail = (key: string) => {
    setError(t(key));
  };

  const submit = async () => {
    if (busy) return;
    setError(null);
    if (name.trim().length > IB_MAX_NAME) return fail('ib.invalidName');
    if (!IB_TICKER_RE.test(ticker.trim())) return fail('runInvalidTicker');
    const parsed = parseIbSettingsText({
      pool,
      splits,
      volatility,
      takeProfit,
      takeProfitType,
      acceptance,
      firstBig,
      midBig,
      ladderCover,
      ladderRows,
      compounding,
    });
    if ('errorKey' in parsed) return fail(parsed.errorKey);
    if (!isPercentText(cost.trim(), 3)) return fail('runInvalidCostPpm');

    setBusy(true);
    try {
      const res = await ibApi.createRun({
        name: name.trim() === '' ? ticker.trim().toUpperCase() : name.trim(),
        ticker: ticker.trim().toUpperCase(),
        ...parsed.settings,
        costPpm: percentTextToPpm(cost.trim(), 3),
      });
      setCreatedId(res.id);
      onRunCreated?.(res.id);
    } catch (err) {
      setError(errorText(err, t, 'ibErr'));
    } finally {
      setBusy(false);
    }
  };

  if (createdId !== null) {
    return (
      <div className="space-y-4">
        <div role="status" className="rounded border border-positive/40 bg-positive/10 px-3 py-2 text-sm text-positive">
          {t('ib.created', { id: createdId })}{' '}
          <a href={`#/ib/${createdId}`} className="font-medium underline" onClick={() => onCreated(createdId)}>
            #{createdId}
          </a>
        </div>
        <div className="flex justify-end gap-2">
          <Button onClick={onCancel}>{t('cancel')}</Button>
          <Button variant="primary" onClick={() => onCreated(createdId)}>
            {t('ib.runsTitle')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error !== null && (
        <div className="rounded border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('runName')}>
          <Input data-testid="ibNameInput" value={name} onChange={(e) => setName(e.target.value)} autoFocus data-autofocus />
        </Field>
        <Field label={t('runTicker')}>
          <Input
            data-testid="ibTickerInput"
            value={ticker}
            onChange={(e) => setTicker(e.target.value.toUpperCase())}
            placeholder="TQQQ"
          />
        </Field>
        <Field label={t('ib.poolLabel')} hint={t('ib.poolHint')}>
          <Input data-testid="ibPoolInput" value={pool} onChange={(e) => setPool(e.target.value)} inputMode="decimal" placeholder="10000" />
        </Field>
        <Field label={t('ib.splitsLabel')} hint={t('ib.splitsHint')}>
          <Select data-testid="ibSplitsSelect" value={splits} onChange={(e) => setSplits(Number(e.target.value) as IbSplits)}>
            {SPLITS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('ib.volatilityLabel')} hint={t('ib.volatilityHint')}>
          <Input
            data-testid="ibVolatilityInput"
            value={volatility}
            onChange={(e) => setVolatilityText(e.target.value)}
            inputMode="decimal"
          />
        </Field>
        <Field label={t('ib.takeProfitLabel')} hint={t('ib.takeProfitHint')}>
          <Input
            data-testid="ibTakeProfitInput"
            value={takeProfit}
            onChange={(e) => setTakeProfitText(e.target.value)}
            inputMode="decimal"
          />
        </Field>
        <Field label={t('ib.takeProfitTypeLabel')} hint={t('ib.takeProfitTypeHint')}>
          <Select
            data-testid="ibTakeProfitTypeSelect"
            value={takeProfitType}
            onChange={(e) => setTakeProfitType(e.target.value as IbTakeProfitType)}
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
            value={acceptance}
            onChange={(e) => setAcceptance(e.target.value)}
            inputMode="decimal"
          />
        </Field>
        <Field label={t('ib.firstBigLabel')} hint={t('ib.firstBigHint')}>
          <Input data-testid="ibFirstBigInput" value={firstBig} onChange={(e) => setFirstBig(e.target.value)} inputMode="decimal" />
        </Field>
        <Field label={t('ib.midBigLabel')} hint={t('ib.midBigHint')}>
          <Input data-testid="ibMidBigInput" value={midBig} onChange={(e) => setMidBig(e.target.value)} inputMode="decimal" />
        </Field>
        <Field label={t('ib.ladderCoverLabel')} hint={t('ib.ladderCoverHint')}>
          <Input
            data-testid="ibLadderCoverInput"
            value={ladderCover}
            onChange={(e) => setLadderCover(e.target.value)}
            inputMode="decimal"
          />
        </Field>
        <Field label={t('ib.ladderRowsLabel')} hint={t('ib.ladderRowsHint')}>
          <Input
            data-testid="ibLadderRowsInput"
            value={ladderRows}
            onChange={(e) => setLadderRows(e.target.value)}
            inputMode="numeric"
          />
        </Field>
        <div>
          <Field label={t('runCostPpm')} hint={t('runForm.costHint')}>
            <Input
              data-testid="ibCostInput"
              value={cost}
              onChange={(e) => setCost(e.target.value)}
              inputMode="decimal"
              placeholder="0.070"
            />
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
              checked={compounding}
              onChange={(e) => setCompounding(e.target.checked)}
              className="h-3.5 w-3.5 accent-primary"
            />
            {t('ib.compoundingLabel')}
          </label>
          <span className="mt-1 block text-[11px] leading-snug text-muted-foreground">{t('ib.compoundingHint')}</span>
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>{t('cancel')}</Button>
        <Button variant="primary" busy={busy} onClick={() => void submit()}>
          {t('create')}
        </Button>
      </div>
    </div>
  );
}
