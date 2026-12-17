// "Edit and book" for one assumed day of an IB run: the fills the close implies as editable lines, every order of the day
// with its mark and a tick, and "Book", which settles the day with the lines as they stand. With no line it records that nothing filled.
// A request that fails without a refusal may have booked the day: the page is asked to re-read and the dialog stays open.
import { useRef, useState, type FormEvent } from 'react';

import { ApiError } from '../../api';
import { ibApi } from '../../api.ib';
import type { IbAssumedDayDto, IbAssumedRowDto, IbSettleFillInput, IbTakeProfitType } from '../../api.ib.types';
import { autoFeeUsd } from '../../autofee';
import { centsToUsdText, isoDate, priceInputValue } from '../../format';
import { useT } from '../../i18n';
import { Button, Modal, TableWrap, Th } from '../ui';
import { ibWriteErrorText } from './cycleEndText';
import { IbAssumedOrders } from './IbAssumedOrders';
import { IbEarlyLossStep } from './IbEarlyLossStep';
import { IbAssumedLine, type IbAssumedLineState as Line, type IbAssumedLineText as LineText } from './IbAssumedLine';
import { needsReread } from './ibAssumedText';
import { ibFillChecks, type IbFillField } from './ibFillChecks';
import type { IbResent } from './ibText';
import { useCycleEndAccept } from './useCycleEndAccept';

export interface IbAssumedDialogProps {
  runId: number;
  day: IbAssumedDayDto;
  /** The day is the finished one whose close is not stored yet: the hint says so, and an uncertain order is not known. */
  closePending?: boolean;
  /** The fee rate of the day's cycle: the fee of a line the owner adds or changes. */
  costPpm: number;
  /** The run's take-profit type: only a run whose take-profit is `normal` has the "Filled after the close" box on its take-profit lines. */
  takeProfitType: IbTakeProfitType;
  onClose: () => void;
  /**
   * The day was booked (`resent`: the changed orders were logged, `delivered`: Telegram got them), or a request failed in a way that may have booked it or
   * that says the page is stale: the page re-reads.
   */
  onSaved: (outcome: IbResent) => void;
}

const EMPTY_LINE: LineText = { side: 'buy', shares: '', price: '', fee: '', orderKind: '' };

export function IbAssumedDialog({ runId, day, closePending = false, costPpm, takeProfitType, onClose, onSaved }: IbAssumedDialogProps) {
  const t = useT();
  const nextId = useRef(0);
  const newLine = (text: LineText, limit = false, bookIndex?: number, afterClose = false): Line => ({
    id: nextId.current++, feeTouched: false, limit, bookIndex, afterClose, ...text,
  });
  const orderLine = (row: IbAssumedRowDto, price: string | null, fee: string): LineText => ({
    side: row.side,
    shares: String(row.shares),
    price: priceInputValue(price),
    fee,
    orderKind: row.kind,
  });

  // A day of a logged state or a simulator has no `book`: its rows are the orders.
  const book = day.book ?? day.rows;
  // The line of an order the stored prices say filled: at its fill price and fee, the box ticked when its place is after the close.
  const filledLine = (row: IbAssumedRowDto, index: number): Line =>
    newLine(orderLine(row, row.fillPrice, centsToUsdText(row.feeCents)), row.type === 'limit', index, row.place === 'after-close');
  // The server counts a day's filled limit orders before its close fills, each group as sent: the lines are listed in that order.
  const [lines, setLines] = useState<Line[]>(() => {
    const filled = book.flatMap((row, index) => (row.outcome === 'filled' ? [{ row, index }] : []));
    return [...filled.filter(({ row }) => row.type === 'limit'), ...filled.filter(({ row }) => row.type !== 'limit')].map(({ row, index }) =>
      filledLine(row, index),
    );
  });
  const [step, setStep] = useState<'form' | 'nothing'>('form');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bad, setBad] = useState<{ line: number; field: IbFillField } | null>(null);
  // `busy` is the state of the render a handler was made in; this also stops a second call made before the next render.
  const sending = useRef(false);
  const { withAccept, dialog: cycleEndDialog } = useCycleEndAccept();
  const [lost, setLost] = useState<{ fills: IbSettleFillInput[]; dates: string[]; token: string | undefined } | null>(null);
  const date = isoDate(day.date);
  const afterCloseBox = takeProfitType === 'normal';
  const hasBox = (line: Line): boolean => afterCloseBox && line.orderKind === 'take-profit';

  const change = (id: number, patch: Partial<LineText>) =>
    setLines((all) =>
      all.map((line) => {
        if (line.id !== id) return line;
        const next = { ...line, ...patch };
        // A typed fee stays, an emptied one too (it is sent as none and the server books the cycle's rate): only the shares and the
        // price move a fee the owner never edited.
        if (patch.fee !== undefined) next.feeTouched = true;
        else if (!next.feeTouched && (patch.shares !== undefined || patch.price !== undefined)) next.fee = autoFeeUsd(next.shares, next.price, costPpm);
        return next;
      }),
    );

  const tick = (index: number, on: boolean) =>
    setLines((all) => {
      const others = all.filter((line) => line.bookIndex !== index);
      if (!on) return others;
      const row = book[index]!;
      // A likely order comes back as it was prefilled; any other at its order price (none for a MOC order) with the fee of the rate.
      const at = orderLine(row, row.price, '');
      const ticked =
        row.outcome === 'filled' ? filledLine(row, index) : newLine({ ...at, fee: autoFeeUsd(at.shares, at.price, costPpm) }, row.type === 'limit', index);
      // A limit order goes after the last limit line; a close order among the close lines at its place in the order sent (before a line the owner added).
      const after =
        row.type === 'limit'
          ? others.reduce((end, line, i) => (line.limit ? i + 1 : end), 0)
          : others.findIndex((line) => !line.limit && (line.bookIndex === undefined || line.bookIndex > index));
      const place = after === -1 ? others.length : after;
      return [...others.slice(0, place), ticked, ...others.slice(place)];
    });

  // The fills to send, or the first line that fails a client check with its message.
  const checked = (): IbSettleFillInput[] | { line: number; field: IbFillField; error: string } => {
    const fills: IbSettleFillInput[] = [];
    for (const line of lines) {
      const result = ibFillChecks(t, { side: line.side, shares: line.shares, price: line.price, fee: line.fee, filledOn: date });
      if ('error' in result) return { line: line.id, field: result.field, error: result.error };
      const { side, shares, price, fee } = result.value;
      fills.push({
        side, shares, price, fee,
        ...(line.orderKind === '' ? {} : { orderKind: line.orderKind }),
        ...(hasBox(line) ? { afterClose: line.afterClose } : {}),
      });
    }
    return fills;
  };

  // A 409 `ib-early-sale-lost` (another day's early sale would stop counting) opens the early-loss step; "Save anyway" sends the same fills again
  // (`early`) with `acceptEarlyLoss`, and with the token of the cycle end accepted before it.
  const send = async (fills: IbSettleFillInput[], early?: { token: string | undefined }) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    // The step makes room for what the re-send may answer (a changed cycle end shows its warning on top, alone).
    if (early !== undefined) setLost(null);
    let sent = early?.token;
    try {
      const booked = await withAccept((acceptCycleEnd) => {
        sent = acceptCycleEnd ?? early?.token;
        return ibApi.settleByHand(runId, date, fills, { acceptCycleEnd: sent, ...(early === undefined ? {} : { acceptEarlyLoss: true }) });
      }, early?.token);
      // Cancelled at the warning: nothing was booked.
      if (booked === null) return;
      onSaved({ resent: booked.resent, delivered: booked.delivered });
      onClose();
    } catch (err) {
      if (early === undefined && err instanceof ApiError && err.code === 'ib-early-sale-lost') {
        const dates = Array.isArray(err.body.dates) ? err.body.dates.filter((x): x is string => typeof x === 'string') : [];
        setLost({ fills, dates, token: sent });
        return;
      }
      // Anything but a refusal may have booked the day, and two refusals say the page is stale: the page re-reads behind the
      // dialog, which stays open with the error.
      if (needsReread(err)) onSaved({ resent: false, delivered: false });
      setError(ibWriteErrorText(err, t));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const earlyStep = lost !== null && (
    <IbEarlyLossStep dates={lost.dates} deleting={false} busy={busy} onAccept={() => void send(lost.fills, { token: lost.token })} onCancel={() => setLost(null)} />
  );

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBad(null);
    if (lines.length === 0) return setStep('nothing');
    const fills = checked();
    if (!Array.isArray(fills)) {
      setBad({ line: fills.line, field: fills.field });
      return setError(fills.error);
    }
    void send(fills);
  };

  const errorLine = error !== null && (
    <p data-testid="error" role="alert" className="whitespace-pre-line text-sm text-red-600 dark:text-red-400">
      {error}
    </p>
  );
  const title = t('ib.assumed.dialogTitle', { date });

  if (step === 'nothing') {
    const back = () => {
      setError(null);
      setStep('form');
    };
    return (
      <>
        <Modal key="nothing" title={title} onClose={onClose} closeOnEscape={false} dismissible={!busy}>
          <div className="space-y-3">
            <p className="text-sm">{t('ib.assumed.bookNothingConfirm', { date })}</p>
            {errorLine}
            <div className="flex justify-end gap-2">
              <Button data-autofocus disabled={busy} onClick={back}>
                {t('cancel')}
              </Button>
              <Button variant="primary" busy={busy} onClick={() => void send([])}>
                {t('confirm')}
              </Button>
            </div>
          </div>
        </Modal>
        {cycleEndDialog}
        {earlyStep}
      </>
    );
  }

  return (
    <>
      <Modal key="form" title={title} onClose={onClose} wide closeOnEscape={false} dismissible={!busy}>
        <form onSubmit={submit} className="space-y-3">
          <p className="text-sm text-muted-foreground">{closePending ? t('ib.assumed.dialogHintNoClose', { date }) : t('ib.assumed.dialogHint')}</p>
          {lines.length > 0 && (
            <TableWrap>
              <thead>
                <tr>
                  <Th>{t('manualSide')}</Th>
                  <Th>{t('manualQty')}</Th>
                  <Th>{t('manualPrice')}</Th>
                  <Th>{t('manualFee')}</Th>
                  <Th>{t('ib.fill.kind')}</Th>
                  <Th>
                    <span className="sr-only">{t('dialog.delete')}</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line, i) => (
                  <IbAssumedLine
                    key={line.id}
                    line={line}
                    index={i}
                    costPpm={costPpm}
                    invalid={line.id === bad?.line ? bad.field : null}
                    afterCloseBox={afterCloseBox}
                    onChange={(patch) => change(line.id, patch)}
                    onAfterClose={(afterClose) => setLines((all) => all.map((x) => (x.id === line.id ? { ...x, afterClose } : x)))}
                    onRemove={() => setLines((all) => all.filter((x) => x.id !== line.id))}
                  />
                ))}
              </tbody>
            </TableWrap>
          )}
          <Button data-testid="ibAssumedAddLine" onClick={() => setLines((all) => [...all, newLine(EMPTY_LINE)])}>
            {t('ib.assumed.addLine')}
          </Button>
          {book.length > 0 && (
            <IbAssumedOrders
              rows={book}
              high={day.high}
              closePending={closePending}
              ticked={(i) => lines.some((line) => line.bookIndex === i)}
              onTick={tick}
            />
          )}
          {errorLine}
          <div className="flex items-center justify-end gap-2">
            <Button disabled={busy} onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button type="submit" variant="primary" data-testid="ibAssumedBook" busy={busy}>
              {t(lines.length === 0 ? 'ib.assumed.bookNothing' : 'ib.assumed.book')}
            </Button>
          </div>
        </form>
      </Modal>
      {cycleEndDialog}
      {earlyStep}
    </>
  );
}
