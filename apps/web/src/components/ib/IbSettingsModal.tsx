// Settings dialog of an IB run: every setting of the create form except the name and the ticker, plus the fee rate.
import type { IbOrdersAnswer } from '../../api.ib.assumed.types';
import { useState } from 'react';

import { ibApi } from '../../api.ib';
import type { IbRunDto, IbSettingsCheckDto, IbSplits, IbTakeProfitType } from '../../api.ib.types';
import { errorText } from '../../errortext';
import { centsToUsdText, costInputText } from '../../format';
import { useT } from '../../i18n';
import { limitDecimals } from '../../usd';
import { Button, ErrorNote, Field, Input, Modal, Select } from '../ui';
import { IbReverseChoice } from './IbReverseChoice';
import { settingsBody, type IbSettingsBody } from './ibSettingsBody';
import { ppmInputText } from './ibText';
import { ReverseAboveField } from './ReverseAboveField';
import { ReverseOnPriceField } from './ReverseOnPriceField';
import { reverseInputText } from './reverseText';

const SPLITS: IbSplits[] = [20, 30, 40];
const TAKE_PROFIT_TYPES: IbTakeProfitType[] = ['normal', 'loc'];

export function IbSettingsModal({
  run,
  cycleSplits,
  onClose,
  onSaved,
}: {
  run: IbRunDto;
  /** The split count of the run's current cycle, which a new threshold applies to at once; the run's own count by default. */
  cycleSplits?: IbSplits;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useT();
  const s = run.settings;
  const currentSplits = cycleSplits ?? s.splits;
  const [pool, setPool] = useState(centsToUsdText(s.poolCents));
  const [splits, setSplits] = useState<IbSplits>(s.splits);
  const [volatility, setVolatility] = useState(ppmInputText(s.volatilityPpm));
  const [takeProfit, setTakeProfit] = useState(ppmInputText(s.takeProfitPpm));
  const [takeProfitType, setTakeProfitType] = useState<IbTakeProfitType>(s.takeProfitType);
  const [acceptance, setAcceptance] = useState(ppmInputText(s.acceptancePpm));
  const [firstBig, setFirstBig] = useState(ppmInputText(s.firstBigPpm));
  const [midBig, setMidBig] = useState(ppmInputText(s.midBigPpm));
  const [ladderCover, setLadderCover] = useState(ppmInputText(s.ladderCoverPpm));
  const [ladderRows, setLadderRows] = useState(String(s.ladderMaxRows));
  const [compounding, setCompounding] = useState(s.compounding);
  const [reverseAbove, setReverseAbove] = useState(reverseInputText(s.reverseAboveTenths));
  const [reverseOnPrice, setReverseOnPrice] = useState(s.reverseOnPrice === true);
  const [cost, setCost] = useState(costInputText(run.costPpm));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // `fixedFrom`: the day a saved reverse change applies from, when today's close orders were fixed.
  const [saved, setSaved] = useState<{ orders: IbOrdersAnswer; fixedFrom: string | null } | null>(null);
  const [ask, setAsk] = useState<{ body: IbSettingsBody; check: IbSettingsCheckDto } | null>(null);

  // Runs one request; a failure is worded on the form (or on the question), and the buttons are off meanwhile.
  const guarded = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      setError(errorText(err, t, 'ibErr'));
    } finally {
      setBusy(false);
    }
  };

  const persist = async (body: IbSettingsBody, from?: 'now' | 'next', check?: IbSettingsCheckDto) => {
    const res = await ibApi.saveSettings(run.id, body, from);
    const reverse = 'reverseAboveTenths' in body || 'reverseOnPrice' in body;
    setAsk(null);
    setSaved({ orders: res?.orders ?? null, fixedFrom: check?.closeFixed && reverse ? check.date : null });
    onSaved();
  };

  const submit = async () => {
    if (busy) return;
    setError(null);
    const made = settingsBody({
      form: {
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
        reverseAbove,
        reverseOnPrice,
      },
      stored: s,
      storedCostPpm: run.costPpm,
      currentSplits,
      cost,
    });
    if ('errorKey' in made) return setError(t(made.errorKey, made.params));
    if ('unchanged' in made) return setError(t('settingsUnchanged'));
    const { body } = made;
    if (run.status !== 'active') return guarded(() => persist(body));
    await guarded(async () => {
      const check = await ibApi.checkSettings(run.id, body);
      const flip = check?.flip;
      if (flip === 'enters' || flip === 'leaves') return setAsk({ body, check });
      await persist(body, undefined, check);
    });
  };

  const choose = (from: 'now' | 'next') => {
    if (busy || ask === null) return;
    setError(null);
    void guarded(() => persist(ask.body, from, ask.check));
  };

  const percent = (testId: string, value: string, set: (v: string) => void) => (
    <Input data-testid={testId} value={value} onChange={(e) => set(e.target.value)} inputMode="decimal" />
  );

  return (
    <Modal title={t('ib.settingsTitle')} onClose={onClose} closeOnEscape={false}>
      {saved !== null ? (
        <div className="space-y-3">
          <div
            role="status"
            className={`rounded border px-3 py-2 text-sm ${
              saved.orders === 'differ' ? 'border-warning/40 bg-warning/10 text-warning' : 'border-positive/40 bg-positive/10 text-positive'
            }`}
          >
            {t(saved.orders === 'differ' ? 'ib.settingsSavedDiffer' : 'ib.settingsSaved')}
            {saved.orders === 'sent' && ` ${t('ib.assumed.resultSent')}`}
            {saved.fixedFrom !== null && ` ${t('ib.reverseFixedDay', { date: saved.fixedFrom })}`}
          </div>
          <div className="flex justify-end">
            <Button onClick={onClose}>{t('close')}</Button>
          </div>
        </div>
      ) : ask !== null ? (
        <div className="space-y-3">
          {error !== null && <ErrorNote message={error} />}
          <IbReverseChoice
            check={ask.check}
            body={ask.body}
            busy={busy}
            onNow={() => choose('now')}
            onNext={() => choose('next')}
            onSave={() => choose('now')}
            onCancel={() => {
              setError(null);
              setAsk(null);
            }}
          />
        </div>
      ) : (
        <div className="space-y-3">
          {error !== null && <ErrorNote message={error} />}
          <p data-testid="ibSettingsNote" className="text-sm text-muted-foreground">
            {t('ib.settingsNote')}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('ib.poolLabel')} hint={t('ib.poolHint')}>
              <Input
                data-testid="ibPoolInput"
                value={pool}
                onChange={(e) => setPool(limitDecimals(e.target.value, pool))}
                inputMode="decimal"
                autoFocus
                data-autofocus
              />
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
            <ReverseAboveField value={reverseAbove} onChange={setReverseAbove} splits={splits} />
            <ReverseOnPriceField checked={reverseOnPrice} onChange={setReverseOnPrice} />
            <Field label={t('ib.volatilityLabel')} hint={t('ib.volatilityHint')}>
              {percent('ibVolatilityInput', volatility, setVolatility)}
            </Field>
            <Field label={t('ib.takeProfitLabel')} hint={t('ib.takeProfitHint')}>
              {percent('ibTakeProfitInput', takeProfit, setTakeProfit)}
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
              {percent('ibAcceptanceInput', acceptance, setAcceptance)}
            </Field>
            <Field label={t('ib.firstBigLabel')} hint={t('ib.firstBigHint')}>
              {percent('ibFirstBigInput', firstBig, setFirstBig)}
            </Field>
            <Field label={t('ib.midBigLabel')} hint={t('ib.midBigHint')}>
              {percent('ibMidBigInput', midBig, setMidBig)}
            </Field>
            <Field label={t('ib.ladderCoverLabel')} hint={t('ib.ladderCoverHint')}>
              {percent('ibLadderCoverInput', ladderCover, setLadderCover)}
            </Field>
            <Field label={t('ib.ladderRowsLabel')} hint={t('ib.ladderRowsHint')}>
              <Input
                data-testid="ibLadderRowsInput"
                value={ladderRows}
                onChange={(e) => setLadderRows(e.target.value)}
                inputMode="numeric"
              />
            </Field>
            <Field label={t('runCostPpm')} hint={t('ib.costHint')}>
              <Input
                data-testid="ibCostInput"
                value={cost}
                onChange={(e) => setCost(e.target.value)}
                inputMode="decimal"
                placeholder="0.070"
              />
            </Field>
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
            <Button onClick={onClose}>{t('cancel')}</Button>
            <Button variant="primary" busy={busy} data-testid="ibSettingsSave" onClick={() => void submit()}>
              {t('save')}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
