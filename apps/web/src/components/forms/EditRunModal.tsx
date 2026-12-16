import { useRef, useState } from 'react';
import { api, ApiError, usdToCents } from '../../api';
import type { BucketDto } from '../../api';
import { errorText } from '../../errortext';
import { useT } from '../../i18n';
import { cutLossToPpm, gapToPpm, isCutLossText, isGapText, ppmToPercentText } from '../../gaps';
import { centsToUsdText, priceUsd } from '../../format';
import { stopCheckUnavailable, underwaterStopCount } from '../../cutloss';
import { limitDecimals } from '../../usd';
import { poolAfterTopUp } from '../../viewmodels';
import { Button, ErrorNote, Field, Input, Modal } from '../ui';

// Combined run edit: pool top-up + buy/sell price gaps + cut-loss, one Save.
// The pool field is a top-up (the endpoint sets an absolute amount, so we send
// the pool the dialog opened with + addition, and that pool as `fromPoolCents`: a pool
// changed since is refused 409 `pool-changed`, worded here, re-read through `onStale`,
// the typed amount kept). A save whose pool step succeeded and whose gaps step failed
// sends only the gaps on retry; the gaps are sent only when one of the three fields
// differs from what the dialog loaded. The gap and cut-loss fields are percent text in,
// integer ppm out (blank = 0 = strategy default / off). A new cut-loss can put the stop
// above the market for buckets already down; that is warned about (from the
// held buckets and latest close passed in), never blocked.
export function EditRunModal({
  runId,
  poolCents,
  initialBuyPpm,
  initialSellPpm,
  initialCutLossPpm,
  buckets,
  latestClose,
  runClosed = false,
  onClose,
  onSaved,
  onStale,
}: {
  runId: number;
  poolCents: number;
  initialBuyPpm: number;
  initialSellPpm: number;
  initialCutLossPpm: number;
  buckets: BucketDto[];
  /** Latest known close, myriadths as a decimal string; null when unknown. */
  latestClose: string | null;
  /** A closed run takes no pool top-up (the server refuses it); its gaps and cut-loss stay editable. */
  runClosed?: boolean;
  onClose: () => void;
  onSaved: () => void;
  /** The pool changed since the dialog opened, or a step saved before another failed: the host re-reads the run. */
  onStale: () => void;
}) {
  const t = useT();
  const [amount, setAmount] = useState('');
  const [buyGap, setBuyGap] = useState(ppmToPercentText(initialBuyPpm));
  const [sellGap, setSellGap] = useState(ppmToPercentText(initialSellPpm));
  const [cutLoss, setCutLoss] = useState(ppmToPercentText(initialCutLossPpm, 1));
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  // The pool the top-up is added to and compared against on the server; a refusal moves it to the pool now.
  const [fromPool, setFromPool] = useState(poolCents);
  const [poolSaved, setPoolSaved] = useState(false);
  const [sentNothing, setSentNothing] = useState(false);
  const loaded = useRef({
    buy: ppmToPercentText(initialBuyPpm),
    sell: ppmToPercentText(initialSellPpm),
    cutLoss: ppmToPercentText(initialCutLossPpm, 1),
  }).current;

  const cutLossValid = cutLoss === '' || isCutLossText(cutLoss);
  const gapsValid = (buyGap === '' || isGapText(buyGap)) && (sellGap === '' || isGapText(sellGap)) && cutLossValid;
  const cutLossPpm = cutLossValid ? cutLossToPpm(cutLoss) : 0;
  const underwater = underwaterStopCount(buckets, cutLossPpm, latestClose);
  const closeUnknown = stopCheckUnavailable(buckets, cutLossPpm, latestClose);

  const gapsChanged = buyGap !== loaded.buy || sellGap !== loaded.sell || cutLoss !== loaded.cutLoss;
  // A save with no top-up and the gaps as loaded sends nothing: it says so, and it is not a save.
  const nothingChanged = sentNothing && !gapsChanged && (runClosed || poolSaved || amount === '');

  const submit = async () => {
    if (busy || !gapsValid) return;
    let total: number | null = null;
    if (!runClosed && !poolSaved && amount !== '') {
      const add = usdToCents(amount);
      total = add === null ? null : poolAfterTopUp(fromPool, add);
      if (total === null) {
        setFieldError(t('poolInvalidAmount'));
        return;
      }
    }
    if (total === null && !gapsChanged && !poolSaved) {
      setSentNothing(true);
      return;
    }
    setSentNothing(false);
    setBusy(true);
    setSubmitError(null);
    let poolDone = false;
    try {
      if (total !== null) {
        try {
          await api.setPool(runId, total, fromPool);
          poolDone = true;
          setPoolSaved(true);
        } catch (err) {
          const now = err instanceof ApiError && err.code === 'pool-changed' ? err.body.poolCents : null;
          if (typeof now === 'number' && Number.isInteger(now)) {
            setFromPool(now);
            setSubmitError(t('poolChanged', { pool: centsToUsdText(now) }));
            onStale();
          } else setSubmitError(errorText(err, t));
          return;
        }
      }
      if (gapsChanged) {
        try {
          await api.setGaps(runId, { buyGapPpm: gapToPpm(buyGap), sellGapPpm: gapToPpm(sellGap), cutLossPpm });
        } catch (err) {
          if (err instanceof ApiError && err.code !== 'run-closed') setSubmitError(`${t('runDetail.gapSaveFailed')} (${err.code})`);
          else setSubmitError(errorText(err, t));
          if (poolDone) onStale();
          return;
        }
      }
      setSaved(true);
      onSaved();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t('poolTitle')} onClose={onClose} closeOnEscape={false}>
      {saved ? (
        <div className="space-y-3">
          <div role="status" className="rounded border border-positive/40 bg-positive/10 px-3 py-2 text-sm text-positive">
            {t('poolAdded')}
          </div>
          <div className="flex justify-end">
            <Button onClick={onClose}>{t('close')}</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {fieldError !== null && <ErrorNote message={fieldError} />}
          {submitError !== null && <ErrorNote message={submitError} />}
          {nothingChanged && (
            <div role="status" data-testid="poolNothingChanged" className="rounded border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
              {t('poolNothingChanged')}
            </div>
          )}
          {!runClosed && (
            <Field label={t('poolAddAmount')}>
              <Input
                data-testid="poolTopupInput"
                value={amount}
                disabled={poolSaved}
                onChange={(e) => {
                  setAmount(limitDecimals(e.target.value, amount));
                  setFieldError(null);
                }}
                inputMode="decimal"
                placeholder="1000"
                autoFocus
                data-autofocus
              />
            </Field>
          )}
          <div className="grid grid-cols-3 gap-3">
            <Field label={t('runDetail.buyGap')}>
              <Input
                data-testid="gapBuyInput"
                value={buyGap}
                onChange={(e) => setBuyGap(e.target.value)}
                inputMode="decimal"
                placeholder="0"
                invalid={buyGap !== '' && !isGapText(buyGap)}
              />
            </Field>
            <Field label={t('runDetail.sellGap')}>
              <Input
                data-testid="gapSellInput"
                value={sellGap}
                onChange={(e) => setSellGap(e.target.value)}
                inputMode="decimal"
                placeholder="0"
                invalid={sellGap !== '' && !isGapText(sellGap)}
              />
            </Field>
            <Field label={t('runForm.cutLossLabel')}>
              <Input
                data-testid="cutLossInput"
                value={cutLoss}
                onChange={(e) => setCutLoss(e.target.value)}
                inputMode="decimal"
                placeholder="0"
                invalid={!cutLossValid}
              />
            </Field>
          </div>
          {underwater > 0 && (
            <div
              role="status"
              data-testid="cutLossWarning"
              className="rounded border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning"
            >
              {t('runDetail.cutLossUnderwater', { n: underwater, price: priceUsd(latestClose) })}
            </div>
          )}
          {closeUnknown && (
            <div
              role="status"
              data-testid="cutLossCloseUnknown"
              className="rounded border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning"
            >
              {t('runDetail.cutLossCloseUnknown')}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button onClick={onClose}>{t('cancel')}</Button>
            <Button variant="primary" busy={busy} disabled={!gapsValid} data-testid="runSaveBtn" onClick={() => void submit()}>
              {t('poolAddBtn')}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
