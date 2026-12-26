import { useState, type FormEvent } from 'react';
import { ApiError, api, type BucketIntent } from '../../api';
import { autoFeeUsd } from '../../autofee';
import { errorText } from '../../errortext';
import { useT } from '../../i18n';
import { centsToUsdText, isoDate, priceInputValue, todayIso } from '../../format';
import { MrRecalcResultModal, type RecalcResult } from './RecalcSummary';
import { Button, Field, Modal, Select } from '../ui';
import { MrBucketSelect } from './BucketSelect';
import { MrFillDeleteStep } from './FillDeleteStep';
import { MrFillDialogFields } from './FillDialogFields';
import { buildManualInput, buildUpdatePayload } from './fillDialogInput';
import { useDayOrders, withDayOrders } from './fillDialogOrders';
import type { FillDialogProps } from './fillDialogProps';

// Kept as an export of this module for its existing importers; the derivation itself
// is shared with the pending-fill rows.
export { autoFeeUsd };
export type { FillDialogProps };

// Shared fill dialog (Modal): add mode posts a manual fill, modify mode (a
// `fill` prop) PUTs qty/price/fee/date — side stays locked because the server
// treats it as immutable. With `deletable`, the footer gains Delete →
// an in-dialog confirm step (the server only allows deleting a bucket's last
// fill; that error maps through fillErr.*).
export function MrFillDialog({
  runId,
  costPpm,
  fill,
  deletable = false,
  bucketClosed = false,
  initialSide = 'buy',
  heldBuckets = [],
  mergeableBuckets = [],
  emptyBuckets = [],
  today,
  onClose,
  onSaved,
  onStale,
}: FillDialogProps) {
  const t = useT();
  const modify = fill !== undefined;
  const [side, setSide] = useState<'buy' | 'sell'>(fill ? fill.side : initialSide);
  // One choice per side: a bucket picked for a sell means nothing for a buy.
  const [sellBucket, setSellBucket] = useState('');
  const [buyBucket, setBuyBucket] = useState('');
  // What the buy's choice read as when it was picked: a start of an empty bucket or an add to a held one.
  const [buyIntent, setBuyIntent] = useState<BucketIntent | undefined>(undefined);
  const bucket = side === 'sell' ? sellBucket : buyBucket;
  const [shares, setShares] = useState(fill ? String(fill.shares) : '');
  const [price, setPrice] = useState(fill ? priceInputValue(fill.price) : '');
  const [fee, setFee] = useState(fill ? centsToUsdText(fill.fee) : '');
  const [filledOn, setFilledOn] = useState(fill ? isoDate(fill.filledOn) : (today || todayIso()));
  const [feeTouched, setFeeTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  // Recompute outcome of the last successful save/delete; while set, the
  // render swaps the form for the shared result popup (null = no result yet).
  const [doneResult, setDoneResult] = useState<RecalcResult | null>(null);

  // A manual sell's options also say the target and stop planned for the fill's date.
  const sellingHeld = !modify && side === 'sell';
  const dayOrders = useDayOrders(runId, filledOn, sellingHeld);
  const bucketChoices = dayOrders === null ? heldBuckets : withDayOrders(heldBuckets, dayOrders);

  const showFailure = (err: unknown) => setError(errorText(err, t, 'fillErr'));

  const syncAutoFee = (nextShares: string, nextPrice: string) => {
    if (!feeTouched) setFee(autoFeeUsd(nextShares, nextPrice, costPpm));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const fields = { side, bucket, bucketIntent: buyIntent, shares, price, fee, filledOn };
    let send: () => Promise<number | undefined>;
    if (fill) {
      const built = buildUpdatePayload(fields);
      if (!built.ok) return setError(t(built.errorKey));
      send = async () => (await api.updateFill(runId, fill.id, built.value)).deltaCents;
    } else {
      const built = buildManualInput(fields);
      if (!built.ok) return setError(t(built.errorKey));
      send = async () => {
        await api.addManualFill(runId, built.value);
        return undefined;
      };
    }
    setBusy(true);
    try {
      const deltaCents = await send();
      // A nonzero delta means the save re-booked cash on a closed bucket: keep
      // the dialog open on a success step so the number is actually seen.
      if (deltaCents !== undefined && deltaCents !== 0) setDoneResult({ deltaCents });
      else {
        onSaved();
        onClose();
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'bucket-changed') {
        // The choice no longer holds: ask again on the buckets as they are now.
        setError(t('fillErr.bucket-changed', { n: Number(buyBucket) + 1 }));
        setBuyBucket('');
        setBuyIntent(undefined);
        onStale?.();
      } else showFailure(err);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!fill || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.deleteFill(runId, fill.id);
      // Same contract as submit(): a booked adjustment gets its own step.
      if (res.deltaCents !== 0) setDoneResult({ deltaCents: res.deltaCents });
      else {
        onSaved();
        onClose();
      }
    } catch (err) {
      showFailure(err);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  const errorLine = error !== null && (
    <p data-testid="error" className="text-sm text-red-600 dark:text-red-400">
      {error}
    </p>
  );

  // Closed buckets are settled: touching their fills re-books cash retroactively.
  const closedNote = bucketClosed && (
    <p className="rounded-md bg-warning/10 px-2 py-1.5 text-sm text-warning">{t('closedFillWarning')}</p>
  );

  // Save/delete booked a cash adjustment: the form is replaced by the shared
  // result popup; dismissing it (OK, ✕ or backdrop) acknowledges and notifies.
  if (doneResult !== null) {
    return (
      <MrRecalcResultModal
        result={doneResult}
        onClose={() => {
          onSaved();
          onClose();
        }}
      />
    );
  }

  if (confirming && fill) {
    return (
      <MrFillDeleteStep
        shares={fill.shares}
        busy={busy}
        onDelete={() => void remove()}
        onBack={() => setConfirming(false)}
        onClose={onClose}
      >
        {closedNote}
        {errorLine}
      </MrFillDeleteStep>
    );
  }

  return (
    <Modal title={modify ? t('dialog.editFill') : t('dialog.addFill')} onClose={onClose} closeOnEscape={false}>
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <Field label={t('manualSide')}>
          <Select
            data-testid="manualSideSelect"
            value={side}
            disabled={modify}
            onChange={(e) => setSide(e.target.value as 'buy' | 'sell')}
          >
            <option value="buy">{t('orderSideBuy')}</option>
            <option value="sell">{t('orderSideSell')}</option>
          </Select>
        </Field>
        {!modify && (
          <Field label={t('fillBucket')}>
            <MrBucketSelect
              data-testid="manualBucketSelect"
              aria-label={t('fillBucket')}
              value={bucket}
              side={side}
              held={side === 'sell' ? bucketChoices : mergeableBuckets}
              empty={emptyBuckets}
              onChange={
                side === 'sell'
                  ? setSellBucket
                  : (value) => {
                      setBuyBucket(value);
                      setBuyIntent(value === '' ? undefined : emptyBuckets.includes(Number(value)) ? 'start' : 'add');
                    }
              }
            />
          </Field>
        )}
        <MrFillDialogFields
          shares={shares}
          price={price}
          fee={fee}
          filledOn={filledOn}
          onShares={(v) => {
            setShares(v);
            syncAutoFee(v, price);
          }}
          onPrice={(v) => {
            setPrice(v);
            syncAutoFee(shares, v);
          }}
          onFee={(v) => {
            if (v === fee) return;
            setFee(v);
            setFeeTouched(v.trim() !== '');
            if (v.trim() === '') syncAutoFee(shares, price);
          }}
          onFilledOn={setFilledOn}
        />
        {closedNote}
        {errorLine}
        <div className="flex items-center gap-3">
          <Button onClick={onClose}>{t('cancel')}</Button>
          {modify && deletable && (
            <Button
              data-testid="fillDeleteBtn"
              onClick={() => {
                setError(null);
                setConfirming(true);
              }}
            >
              {t('dialog.delete')}
            </Button>
          )}
          <Button type="submit" variant="primary" busy={busy}>
            {modify ? t('dialog.save') : t('dialog.add')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
