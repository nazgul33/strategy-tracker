// Add, edit and delete dialog of one IB fill. The fee is left to the server (the cycle's rate) until the operator types
// one; the server decides whether the cycle of the date still takes changes.
import { useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../api';
import { ibApi } from '../../api.ib';
import type { IbAccept, IbEarlyDto, IbFillDto, IbFillInput, IbSide, IbTakeProfitType } from '../../api.ib.types';
import { autoFeeUsd } from '../../autofee';
import { centsToUsdText, isoDate, priceInputValue } from '../../format';
import { useT } from '../../i18n';
import { VrDeleteStep } from '../vr/VrDeleteStep';
import { Button, Field, Input, Modal, Select } from '../ui';
import { ibWriteErrorText } from './cycleEndText';
import { IB_ORDER_KINDS } from './ibEntryText';
import { ibFillChecks } from './ibFillChecks';
import { fillSettleWarning, type IbWarnDay } from './ibFillWarning';
import { rowKindText } from './ibText';
import { useCycleEndAccept } from './useCycleEndAccept';

export interface IbFillDialogProps {
  runId: number;
  /** The fee rate of the cycle the fill belongs to (the current cycle's for a new fill). */
  costPpm: number;
  /** The server's default trade date for a new fill: the last trading day whose close has passed. */
  fillDate: string;
  /** When present the dialog edits this fill instead of adding a new one. */
  fill?: IbFillDto;
  /** The unsettled days a typed fill would settle (from the run page); the dialog warns when the chosen date is one of them. */
  warnDays?: IbWarnDay[];
  /** The days whose take-profit is assumed before their close is counted (`plan.early`): the warning names the one a typed fill takes away. */
  early?: IbEarlyDto[];
  /** The run's take-profit type: only a run whose take-profit is `normal` has the "Filled after the close" box. */
  takeProfitType: IbTakeProfitType;
  /** Open on the delete confirmation (the row's Delete button). */
  startOnDelete?: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export function IbFillDialog({ runId, costPpm, fillDate, fill, warnDays, early, takeProfitType, startOnDelete = false, onClose, onSaved }: IbFillDialogProps) {
  const t = useT();
  const [side, setSide] = useState<IbSide>(fill?.side ?? 'buy');
  const [shares, setShares] = useState(fill ? String(fill.shares) : '');
  const [price, setPrice] = useState(fill ? priceInputValue(fill.price) : '');
  const [fee, setFee] = useState(fill ? centsToUsdText(fill.fee) : '');
  const [filledOn, setFilledOn] = useState(fill ? isoDate(fill.filledOn) : fillDate);
  const [orderKind, setOrderKind] = useState(fill?.orderKind ?? '');
  const [feeTouched, setFeeTouched] = useState(false);
  // The box shows where the fill is. The server places a fill from `afterClose` whenever the body has it, so an edit sends it only when the box ends
  // up different from the stored place: an edit of the fee, the price or the date, or a box ticked and unticked again, keeps the place.
  const [afterClose, setAfterClose] = useState(fill?.dayPart === 'after-close');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<'form' | 'delete'>(startOnDelete && fill ? 'delete' : 'form');
  const { withAccept, dialog } = useCycleEndAccept();
  // The acceptance belongs to one exact request: its method, the fill and the body. It is sent again only with that same request (a refusal that
  // comes after the end check, such as the loss of an early sale, is answered and the request repeated); any other request asks again, and any
  // failure of an accepted request other than that refusal takes it back.
  const accepted = useRef<string | null>(null);

  const write = <T,>(key: string, request: (accept: IbAccept) => Promise<T>): Promise<T | null> =>
    withAccept(async (accepting) => {
      if (accepting) accepted.current = key;
      else if (accepted.current !== key) accepted.current = null;
      const sent = accepted.current === key;
      try {
        return await request({ acceptCycleEnd: sent });
      } catch (err) {
        if (sent && !(err instanceof ApiError && err.code === 'ib-early-sale-lost')) accepted.current = null;
        throw err;
      }
    });

  const finish = () => {
    onSaved();
    onClose();
  };

  const syncAutoFee = (nextShares: string, nextPrice: string) => {
    if (!feeTouched) setFee(autoFeeUsd(nextShares, nextPrice, costPpm));
  };

  const hasBox = takeProfitType === 'normal' && orderKind === 'take-profit';

  // The request body, or the message of the first failed client check.
  const input = (): IbFillInput | string => {
    const checked = ibFillChecks(t, { side, shares, price, fee, filledOn });
    if ('error' in checked) return checked.error;
    // An add on the auto fee sends none (the server computes it); an edit always sends the shown one, or the server
    // would recompute it and overwrite a fee the operator set earlier.
    const sendFee = fill !== undefined || feeTouched;
    const body: IbFillInput = { ...checked.value, fee: sendFee ? checked.value.fee : undefined };
    if (orderKind !== '') body.orderKind = orderKind;
    if (hasBox && (fill === undefined || afterClose !== (fill.dayPart === 'after-close'))) body.afterClose = afterClose;
    return body;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const body = input();
    if (typeof body === 'string') {
      setError(body);
      return;
    }
    setBusy(true);
    try {
      const key = `${fill ? `put:${fill.id}` : 'post'}:${JSON.stringify(body)}`;
      const done = await write<unknown>(key, (accept) => (fill ? ibApi.updateFill(runId, fill.id, body, accept) : ibApi.addFill(runId, body, accept)));
      if (done !== null) finish();
    } catch (err) {
      setError(ibWriteErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!fill || busy) return;
    setBusy(true);
    setError(null);
    try {
      const done = await write(`delete:${fill.id}`, (accept) => ibApi.deleteFill(runId, fill.id, accept));
      if (done !== null) finish();
    } catch (err) {
      setError(ibWriteErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  const settleWarning = fillSettleWarning(t, warnDays ?? [], { filledOn, orderKind }, fill, early);

  const errorLine = error !== null && (
    <p data-testid="error" className="whitespace-pre-line text-sm text-red-600 dark:text-red-400">
      {error}
    </p>
  );

  if (step === 'delete' && fill) {
    return (
      <>
        <VrDeleteStep
          message={t('ib.fill.deleteWarning', { n: fill.shares })}
          busy={busy}
          onDelete={() => void remove()}
          onBack={() => {
            setError(null);
            if (startOnDelete) onClose();
            else setStep('form');
          }}
          onClose={onClose}
        >
          {errorLine}
        </VrDeleteStep>
        {dialog}
      </>
    );
  }

  return (
    <>
      <Modal title={fill ? t('dialog.editFill') : t('dialog.addFill')} onClose={onClose} closeOnEscape={false}>
        <form onSubmit={(e) => void submit(e)} className="space-y-3">
          <Field label={t('manualSide')}>
            <Select
              data-testid="ibFillSideSelect"
              data-autofocus
              value={side}
              onChange={(e) => setSide(e.target.value as IbSide)}
            >
              <option value="buy">{t('orderSideBuy')}</option>
              <option value="sell">{t('orderSideSell')}</option>
            </Select>
          </Field>
          <Field label={t('manualQty')}>
            <Input
              data-testid="ibFillSharesInput"
              value={shares}
              onChange={(e) => {
                const v = e.target.value;
                setShares(v);
                syncAutoFee(v, price);
              }}
              inputMode="numeric"
              required
            />
          </Field>
          <Field label={t('manualPrice')} hint={t('manualPriceHint')}>
            <Input
              data-testid="ibFillPriceInput"
              value={price}
              onChange={(e) => {
                const v = e.target.value;
                setPrice(v);
                syncAutoFee(shares, v);
              }}
              inputMode="decimal"
              placeholder="71.80"
              required
            />
          </Field>
          <Field label={`${t('manualFee')} (${t('optional')})`}>
            <Input
              data-testid="ibFillFeeInput"
              value={fee}
              onChange={(e) => {
                const v = e.target.value;
                setFee(v);
                setFeeTouched(v.trim() !== '');
                if (v.trim() === '') setFee(autoFeeUsd(shares, price, costPpm));
              }}
              inputMode="decimal"
              placeholder="0.15"
            />
          </Field>
          <Field label={t('manualFilledOn')} hint={t('ib.fillDateHint')}>
            <Input
              type="date"
              data-testid="ibFillDateInput"
              value={filledOn}
              onChange={(e) => setFilledOn(e.target.value)}
              required
            />
          </Field>
          <Field label={`${t('ib.fill.kind')} (${t('optional')})`}>
            <Select data-testid="ibFillKindSelect" value={orderKind} onChange={(e) => setOrderKind(e.target.value)}>
              <option value="">{t('ib.fill.kindNone')}</option>
              {IB_ORDER_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {rowKindText(t, kind)}
                </option>
              ))}
            </Select>
          </Field>
          {hasBox && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                data-testid="ibFillAfterClose"
                checked={afterClose}
                onChange={(e) => setAfterClose(e.target.checked)}
              />
              {t('ib.fill.afterClose')}
            </label>
          )}
          {settleWarning !== null && (
            <p data-testid="ibFillSettleWarning" role="status" className="rounded border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
              {settleWarning}
            </p>
          )}
          {errorLine}
          <div className="flex items-center gap-3">
            <Button onClick={onClose}>{t('cancel')}</Button>
            {fill && (
              <Button
                data-testid="ibFillDeleteBtn"
                onClick={() => {
                  setError(null);
                  setStep('delete');
                }}
              >
                {t('dialog.delete')}
              </Button>
            )}
            <Button type="submit" variant="primary" busy={busy}>
              {fill ? t('dialog.save') : t('dialog.add')}
            </Button>
          </div>
        </form>
      </Modal>
      {dialog}
    </>
  );
}
