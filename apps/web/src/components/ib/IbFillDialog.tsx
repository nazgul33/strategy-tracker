// Add, edit and delete dialog of one IB fill. The fee is left to the server (the cycle's rate) until the operator types
// one; the server decides whether the cycle of the date still takes changes.
import { useState, type FormEvent } from 'react';
import { ibApi } from '../../api.ib';
import type { IbAssumedDayDto, IbEarlyDto, IbFillDto, IbFillInput, IbOrderDto, IbSide, IbTakeProfitType } from '../../api.ib.types';
import { autoFeeUsd } from '../../autofee';
import { centsToUsdText, isoDate, priceInputValue } from '../../format';
import { useT } from '../../i18n';
import { limitDecimals } from '../../usd';
import { VrDeleteStep } from '../vr/VrDeleteStep';
import { Button, Field, Input, Modal, Select } from '../ui';
import { IB_ORDER_KINDS } from './ibEntryText';
import { ibFillChecks } from './ibFillChecks';
import { fillSettleWarning, fillUnsettleWarning, takeProfitOtherWarning, type IbWarnDay } from './ibFillWarning';
import { rowKindText } from './ibText';
import { useFillWrite, type IbFillResult } from './useFillWrite';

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
  /** The open assumed days with their rows (`plan.assumedDays`): the warning for a take-profit typed against another filled order reads them. */
  assumedDays?: IbAssumedDayDto[];
  /** The orders of the order day and of the day not counted yet: the same warning, for a take-profit typed on a day that is no assumed day yet. */
  orderDays?: { date: string; orders: IbOrderDto[] }[];
  /** The days that only booked fills keep settled (`detail.settledByFills`): the warning for a fill that alone settles its day reads them. */
  settledByFills?: { date: string; fillIds: number[] }[];
  /** The run's take-profit type: only a run whose take-profit is `normal` has the "Filled after the close" box. */
  takeProfitType: IbTakeProfitType;
  /** Open on the delete confirmation (the row's Delete button). */
  startOnDelete?: boolean;
  onClose: () => void;
  /** `result`: what the saved write tells (the add booked the day's other fills and the cycle goes on). */
  onSaved: (result?: IbFillResult) => void;
}

export function IbFillDialog({ runId, costPpm, fillDate, fill, warnDays, early, assumedDays, orderDays, settledByFills, takeProfitType, startOnDelete = false, onClose, onSaved }: IbFillDialogProps) {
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
  const [step, setStep] = useState<'form' | 'delete'>(startOnDelete && fill ? 'delete' : 'form');
  const { send, busy, error, fail, clear, dialogs } = useFillWrite(
    (result) => {
      onSaved(result);
      onClose();
    },
    // Only an add can book the day's other fills with it (an edit and a delete never do).
    fill === undefined ? { takeProfitType } : undefined,
  );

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

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const body = input();
    if (typeof body === 'string') {
      fail(body);
      return;
    }
    const key = `${fill ? `put:${fill.id}` : 'post'}:${JSON.stringify(body)}`;
    send(key, (accept) => (fill ? ibApi.updateFill(runId, fill.id, body, accept) : ibApi.addFill(runId, body, accept)), false, body.filledOn);
  };

  const remove = () => {
    if (fill && !busy) send(`delete:${fill.id}`, (accept) => ibApi.deleteFill(runId, fill.id, accept), true);
  };

  const sharesTyped = /^\d+$/.test(shares.trim()) ? Number(shares.trim()) : NaN;
  const unsettles = fill ? fillUnsettleWarning(t, settledByFills ?? [], fill, step === 'delete' ? 'delete' : { filledOn, orderKind }) : null;
  const warnings = [
    fillSettleWarning(t, warnDays ?? [], { filledOn, orderKind }, fill, early),
    unsettles,
    takeProfitOtherWarning(t, assumedDays ?? [], { side, orderKind, filledOn, shares: sharesTyped, price }, orderDays),
  ].filter((w): w is string => w !== null);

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
          onDelete={remove}
          onBack={() => {
            clear();
            if (startOnDelete) onClose();
            else setStep('form');
          }}
          onClose={onClose}
          dismissible={!busy}
        >
          {unsettles !== null && (
            <p data-testid="ibFillUnsettles" className="mt-2 text-sm text-warning">
              {unsettles}
            </p>
          )}
          {errorLine}
        </VrDeleteStep>
        {dialogs}
      </>
    );
  }

  return (
    <>
      <Modal title={fill ? t('dialog.editFill') : t('dialog.addFill')} onClose={onClose} closeOnEscape={false} dismissible={!busy}>
        <form onSubmit={submit} className="space-y-3">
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
                const v = limitDecimals(e.target.value, price);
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
                const v = limitDecimals(e.target.value, fee);
                if (v === fee) return;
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
          {warnings.length > 0 && (
            <div data-testid="ibFillSettleWarning" role="status" className="space-y-1 rounded border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
              {warnings.map((w) => (
                <p key={w}>{w}</p>
              ))}
            </div>
          )}
          {errorLine}
          <div className="flex items-center gap-3">
            <Button disabled={busy} onClick={onClose}>
              {t('cancel')}
            </Button>
            {fill && (
              <Button
                data-testid="ibFillDeleteBtn"
                disabled={busy}
                onClick={() => {
                  clear();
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
      {dialogs}
    </>
  );
}
