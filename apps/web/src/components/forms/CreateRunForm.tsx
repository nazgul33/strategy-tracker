// "New run" dialog: mean-reversion params + optional opening positions (seed).
import { useState } from 'react';

import { api, usdOrNull, usdToCents } from '../../api';
import type { CreateRunInput } from '../../api.types';
import { cutLossToPpm, gapToPpm, isCutLossText, isGapText, isPercentText, percentTextToPpm } from '../../gaps';
import { errorText } from '../../errortext';
import { useT } from '../../i18n';
import { seedCashErrorKey } from '../../viewmodels';
import { useDefaultCostText } from '../hooks';
import { Button, Field, Input } from '../ui';
import { SeedPoolConfirm, seedPoolFigures, type SeedPoolFigures } from './SeedPoolConfirm';

interface SeedRow {
  shares: string;
  buyPrice: string;
  filledOn: string;
}

const EMPTY_ROW: SeedRow = { shares: '', buyPrice: '', filledOn: '' };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TICKER_RE = /^[A-Za-z.]{1,10}$/;

export function CreateRunForm({
  onCreated,
  onCancel,
}: {
  onCreated: (id: number) => void;
  onCancel: () => void;
}) {
  const t = useT();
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
  const [createdId, setCreatedId] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<{ input: CreateRunInput; figures: SeedPoolFigures } | null>(null);

  const setRow = (i: number, patch: Partial<SeedRow>) =>
    setSeedRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const gapsValid =
    (buyGap === '' || isGapText(buyGap)) &&
    (sellGap === '' || isGapText(sellGap)) &&
    (cutLoss === '' || isCutLossText(cutLoss));

  const submit = async () => {
    if (busy) return;
    // Defense in depth: the create button is disabled while invalid, but a
    // future native form submit would bypass it.
    if (!gapsValid) return;
    setError(null);
    if (!TICKER_RE.test(ticker.trim())) {
      setError(t('runInvalidTicker'));
      return;
    }
    const poolCents = usdToCents(pool);
    if (poolCents === null || poolCents <= 0) {
      setError(t('runInvalidPool'));
      return;
    }
    if (!isPercentText(cost.trim(), 3)) {
      setError(t('runInvalidCostPpm'));
      return;
    }
    let bucketsN: number | undefined;
    if (bucketCount.trim() !== '') {
      bucketsN = Number(bucketCount);
      if (!Number.isInteger(bucketsN) || bucketsN < 2 || bucketsN > 20) {
        setError(t('runInvalidBucketCount'));
        return;
      }
    }
    let seed: { cashCents: number; buckets: { shares: number; buyPrice: string; filledOn: string }[] } | undefined;
    const rows = seedRows.filter((r) => r.shares !== '' || r.buyPrice !== '' || r.filledOn !== '');
    if (rows.length > 0 || seedCash.trim() !== '') {
      const buckets: { shares: number; buyPrice: string; filledOn: string }[] = [];
      for (const r of rows) {
        const shares = Number(r.shares);
        if (!Number.isInteger(shares) || shares <= 0) {
          setError(t('manualInvalidQty'));
          return;
        }
        const price = usdOrNull(r.buyPrice);
        if (price === null) {
          setError(t('manualInvalidPrice'));
          return;
        }
        if (!DATE_RE.test(r.filledOn)) {
          setError(t('manualInvalidDate'));
          return;
        }
        buckets.push({ shares, buyPrice: price, filledOn: r.filledOn });
      }
      // Typed-but-unparsable cash is always invalid (even with no rows);
      // cash is required whenever seed rows exist (even 0).
      const cashCents = usdToCents(seedCash);
      const cashErr = seedCashErrorKey(rows, cashCents, seedCash.trim() !== '');
      if (cashErr !== null) {
        setError(t(cashErr));
        return;
      }
      // Never emit a seed without cashCents: the server requires it. With no
      // rows and no parsable cash there is no seed at all.
      if (rows.length > 0 || cashCents !== null) seed = { cashCents: cashCents!, buckets };
    }

    const input: CreateRunInput = {
      name: name.trim() === '' ? ticker.trim().toUpperCase() : name.trim(),
      ticker: ticker.trim().toUpperCase(),
      costPpm: percentTextToPpm(cost.trim(), 3),
      poolCents,
      bucketCount: bucketsN,
      buyGapPpm: gapToPpm(buyGap),
      sellGapPpm: gapToPpm(sellGap),
      cutLossPpm: cutLossToPpm(cutLoss),
      seed,
    };
    const figures = seed ? seedPoolFigures(seed, poolCents) : null;
    if (figures && figures.poolCents <= 0) {
      setError(t('seedPoolInvalid'));
      return;
    }
    if (figures) setConfirm({ input, figures });
    else await post(input);
  };

  const post = async (input: CreateRunInput) => {
    setBusy(true);
    try {
      const res = await api.createRun(input);
      setCreatedId(res.id);
    } catch (err) {
      setError(errorText(err, t, 'fillErr'));
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  if (createdId !== null) {
    return (
      <div className="space-y-4">
        <div role="status" className="rounded border border-positive/40 bg-positive/10 px-3 py-2 text-sm text-positive">
          {t('runStarted', { id: createdId })}{' '}
          <a href={`#/mr/${createdId}`} className="font-medium underline" onClick={() => onCreated(createdId)}>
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
        <Field label={t('runName')}>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus data-autofocus />
        </Field>
        <Field label={t('runTicker')}>
          <Input value={ticker} onChange={(e) => setTicker(e.target.value.toUpperCase())} placeholder="QQQ" />
        </Field>
        <Field label={t('runPoolCents')}>
          <Input value={pool} onChange={(e) => setPool(e.target.value)} inputMode="decimal" placeholder="10000" />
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

      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">
          {t('seedTitle')} · {t('optional')}
        </summary>
        <div className="mt-3 space-y-3">
          <Field label={t('seedCash')}>
            <Input value={seedCash} onChange={(e) => setSeedCash(e.target.value)} inputMode="decimal" className="w-40" />
          </Field>
          {seedRows.map((r, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                aria-label={t('seedShares')}
                className="w-20"
                inputMode="numeric"
                placeholder={t('seedShares')}
                value={r.shares}
                onChange={(e) => setRow(i, { shares: e.target.value })}
              />
              <Input
                aria-label={t('seedBuyPrice')}
                className="w-28"
                inputMode="decimal"
                placeholder={t('seedBuyPrice')}
                value={r.buyPrice}
                onChange={(e) => setRow(i, { buyPrice: e.target.value })}
              />
              <Input
                aria-label={t('seedFilledOn')}
                className="w-36"
                type="date"
                value={r.filledOn}
                onChange={(e) => setRow(i, { filledOn: e.target.value })}
              />
              <Button
                aria-label={t('seedRemoveRow')}
                variant="danger"
                onClick={() => setSeedRows((prev) => prev.filter((_, j) => j !== i))}
              >
                ✕
              </Button>
            </div>
          ))}
          <Button onClick={() => setSeedRows((prev) => [...prev, EMPTY_ROW])}>{t('seedAddRow')}</Button>
        </div>
      </details>

      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>{t('cancel')}</Button>
        <Button variant="primary" busy={busy} disabled={!gapsValid} onClick={() => void submit()}>
          {t('create')}
        </Button>
      </div>
      {confirm !== null && (
        <SeedPoolConfirm
          figures={confirm.figures}
          busy={busy}
          onCreate={() => void post(confirm.input)}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
