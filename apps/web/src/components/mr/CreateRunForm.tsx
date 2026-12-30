// "New run" dialog: mean-reversion params + optional opening positions (seed).
import { useRef, useState } from 'react';

import { ApiError, api } from '../../api';
import type { CreateRunInput } from '../../api.types';
import { cutLossToPpm, isCutLossText, isGapText, isPercentText } from '../../gaps';
import { errorText } from '../../errortext';
import { useT } from '../../i18n';
import { mrRunHash } from '../../routes';
import { limitDecimals } from '../../usd';
import { useDefaultCostText } from '../hooks';
import { Button, Field, Input } from '../ui';
import { BrokerField, useBrokerChoices } from '../forms/BrokerField';
import { delayedWarningFor } from '../forms/brokerChoice';
import { buildCreateRun } from './createRunInput';
import { MrCreateRunSeedFields, type SeedRow } from './CreateRunSeedFields';
import { MrSeedPoolConfirm, type SeedPoolFigures } from './SeedPoolConfirm';

export function MrCreateRunForm({
  onCreated,
  onCancel,
}: {
  onCreated: (id: number) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const broker = useBrokerChoices();
  const [name, setName] = useState('');
  const [ticker, setTicker] = useState('');
  const [pool, setPool] = useState('');
  const [cost, setCost, costLoadFailed] = useDefaultCostText();
  const [bucketCount, setBucketCount] = useState('');
  const [buyGap, setBuyGap] = useState('');
  const [sellGap, setSellGap] = useState('');
  const [cutLoss, setCutLoss] = useState('');
  const [seedCash, setSeedCash] = useState('');
  const [seedRows, setSeedRows] = useState<SeedRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [createdId, setCreatedId] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<{ input: CreateRunInput; figures: SeedPoolFigures } | null>(null);

  const gapsValid =
    (buyGap === '' || isGapText(buyGap)) &&
    (sellGap === '' || isGapText(sellGap)) &&
    (cutLoss === '' || isCutLossText(cutLoss));
  const delayedPrices = delayedWarningFor(broker.choice, broker.accounts, isCutLossText(cutLoss) ? cutLossToPpm(cutLoss) : 0);

  const submit = async () => {
    if (inFlight.current) return;
    // Defense in depth: the create button is disabled while invalid, but a
    // future native form submit would bypass it.
    if (!gapsValid) return;
    setError(null);
    const request = buildCreateRun({ broker: broker.choice, name, ticker, pool, cost, bucketCount, buyGap, sellGap, cutLoss, seedCash, seedRows });
    if (request.errorKey !== undefined) {
      setError(t(request.errorKey));
      return;
    }
    if (request.figures) setConfirm({ input: request.input, figures: request.figures });
    else await post(request.input);
  };

  const post = async (input: CreateRunInput) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const res = await api.createRun(input);
      setCreatedId(res.id);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'broker-account-unknown') broker.forget();
      setError(errorText(err, t, 'fillErr'));
    } finally {
      inFlight.current = false;
      setBusy(false);
      setConfirm(null);
    }
  };

  if (createdId !== null) {
    return (
      <div className="space-y-4">
        <div role="status" className="rounded border border-positive/40 bg-positive/10 px-3 py-2 text-sm text-positive">
          {t('runStarted', { id: createdId })}{' '}
          <a href={mrRunHash(createdId)} className="font-medium underline" onClick={() => onCreated(createdId)}>
            #{createdId}
          </a>
        </div>
        <div className="flex justify-end gap-2">
          <Button onClick={onCancel}>{t('cancel')}</Button>
          <Button variant="primary" onClick={() => onCreated(createdId)}>
            {t('actionBack')}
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
        <BrokerField accounts={broker.accounts} choice={broker.choice} onChange={broker.setChoice} loading={broker.loading} />
        <Field label={t('runName')}>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus data-autofocus />
        </Field>
        <Field label={t('runTicker')}>
          <Input value={ticker} onChange={(e) => setTicker(e.target.value.toUpperCase())} placeholder="QQQ" />
        </Field>
        <Field label={t('runPoolCents')}>
          <Input value={pool} onChange={(e) => setPool(limitDecimals(e.target.value, pool))} inputMode="decimal" placeholder="10000" />
        </Field>
        <div>
          <Field label={t('runCostPpm')} hint={t('runForm.costHint')}>
            <Input
              data-testid="costInput"
              value={cost}
              onChange={(e) => setCost(e.target.value)}
              inputMode="decimal"
              placeholder="0.070"
              invalid={cost !== '' && !isPercentText(cost.trim(), 3)}
            />
          </Field>
          <span data-testid="costDefaultFailed" role="status" className="mt-1 block text-[11px] text-warning">
            {costLoadFailed ? t('costDefaultFailed') : ''}
          </span>
        </div>
        <Field label={t('runForm.buyGapLabel')} hint={t('runForm.buyGapHint')}>
          <Input
            data-testid="buyGapInput"
            value={buyGap}
            onChange={(e) => setBuyGap(e.target.value)}
            inputMode="decimal"
            placeholder="0"
            invalid={buyGap !== '' && !isGapText(buyGap)}
          />
        </Field>
        <Field label={t('runForm.sellGapLabel')} hint={t('runForm.sellGapHint')}>
          <Input
            data-testid="sellGapInput"
            value={sellGap}
            onChange={(e) => setSellGap(e.target.value)}
            inputMode="decimal"
            placeholder="0"
            invalid={sellGap !== '' && !isGapText(sellGap)}
          />
        </Field>
        <div>
          <Field label={t('runForm.cutLossLabel')} hint={t('runForm.cutLossHint')}>
            <Input
              data-testid="cutLossInput"
              value={cutLoss}
              onChange={(e) => setCutLoss(e.target.value)}
              inputMode="decimal"
              placeholder="0"
              invalid={cutLoss !== '' && !isCutLossText(cutLoss)}
            />
          </Field>
          <span data-testid="brokerDelayedWarning" role="status" className="mt-1 block text-[11px] leading-snug text-warning">
            {delayedPrices ? t('broker.field.delayedWarning') : ''}
          </span>
        </div>
      </div>
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">
          {t('runParamsOptional')} · {t('optional')}
        </summary>
        <div className="mt-3">
          <Field label={t('runBucketCount')}>
            <Input
              value={bucketCount}
              onChange={(e) => setBucketCount(e.target.value)}
              inputMode="numeric"
              placeholder="10"
              className="w-32"
            />
          </Field>
        </div>
      </details>

      <MrCreateRunSeedFields cash={seedCash} onCash={setSeedCash} rows={seedRows} onRows={setSeedRows} />

      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>{t('cancel')}</Button>
        <Button variant="primary" busy={busy} disabled={!gapsValid} onClick={() => void submit()}>
          {t('create')}
        </Button>
      </div>
      {confirm !== null && (
        <MrSeedPoolConfirm
          figures={confirm.figures}
          busy={busy}
          onCreate={() => void post(confirm.input)}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
