// "Edit and book" for one assumed day of an IB run: the fills the close implies as editable lines, the uncertain orders
// to tick, and "Book", which settles the day with the lines as they stand. With no line it records that nothing filled.
// A request that fails without a refusal may have booked the day: the page is asked to re-read and the dialog stays open.
import { useRef, useState, type FormEvent } from 'react';

import { ibApi } from '../../api.ib';
import type { IbAssumedDayDto, IbAssumedRowDto, IbSettleFillInput, IbTakeProfitType } from '../../api.ib.types';
import { autoFeeUsd } from '../../autofee';
import { centsToUsdText, isoDate, priceInputValue } from '../../format';
import { useT } from '../../i18n';
import { Button, Modal, TableWrap, Td, Th } from '../ui';
import { ibWriteErrorText } from './cycleEndText';
import { IbAssumedLine, type IbAssumedLineState as Line, type IbAssumedLineText as LineText } from './IbAssumedLine';
import { needsReread } from './ibAssumedText';
import { ibFillChecks, type IbFillField } from './ibFillChecks';
import { IbOrderCells, IbOrderHeads } from './IbOrderTable';
import type { IbResent } from './ibText';
import { useCycleEndAccept } from './useCycleEndAccept';

export interface IbAssumedDialogProps {
  runId: number;
  day: IbAssumedDayDto;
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

export function IbAssumedDialog({ runId, day, costPpm, takeProfitType, onClose, onSaved }: IbAssumedDialogProps) {
  const t = useT();
  const nextId = useRef(0);
  const newLine = (text: LineText, limit = false, uncertain?: number, afterClose = false): Line => ({
    id: nextId.current++, feeTouched: false, limit, uncertain, afterClose, ...text,
  });
  const orderLine = (row: IbAssumedRowDto, price: string | null, fee: string): LineText => ({
    side: row.side,
    shares: String(row.shares),
    price: priceInputValue(price),
    fee,
    orderKind: row.kind,
  });

  const uncertain = day.rows.filter((row) => row.outcome === 'uncertain');
  // The server counts a day's filled limit orders before its close fills, each group as sent: the lines are listed in that order.
  const [lines, setLines] = useState<Line[]>(() => {
    const filled = day.rows.filter((row) => row.outcome === 'filled');
    const line = (row: IbAssumedRowDto) =>
      newLine(orderLine(row, row.fillPrice, centsToUsdText(row.feeCents)), row.type === 'limit', undefined, row.place === 'after-close');
    return [...filled.filter((row) => row.type === 'limit'), ...filled.filter((row) => row.type !== 'limit')].map(line);
  });
  const [step, setStep] = useState<'form' | 'nothing'>('form');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bad, setBad] = useState<{ line: number; field: IbFillField } | null>(null);
  // `busy` is the state of the render a handler was made in; this also stops a second call made before the next render.
  const sending = useRef(false);
  const { withAccept, dialog: cycleEndDialog } = useCycleEndAccept();
  const date = isoDate(day.date);
  const afterCloseBox = takeProfitType === 'normal';
  const hasBox = (line: Line): boolean => afterCloseBox && line.orderKind === 'take-profit';

  const change = (id: number, patch: Partial<LineText>) =>
    setLines((all) =>
      all.map((line) => {
        if (line.id !== id) return line;
        const next = { ...line, ...patch };
        if (patch.fee !== undefined) next.feeTouched = patch.fee.trim() !== '';
        const figures = patch.shares !== undefined || patch.price !== undefined || patch.fee !== undefined;
        if (figures && !next.feeTouched) next.fee = autoFeeUsd(next.shares, next.price, costPpm);
        return next;
      }),
    );

  const tick = (index: number, on: boolean) =>
    setLines((all) => {
      const others = all.filter((line) => line.uncertain !== index);
      if (!on) return others;
      const row = uncertain[index]!;
      const at = orderLine(row, row.price, '');
      const after = others.reduce((end, line, i) => (line.limit ? i + 1 : end), 0);
      const ticked = newLine({ ...at, fee: autoFeeUsd(at.shares, at.price, costPpm) }, true, index);
      return [...others.slice(0, after), ticked, ...others.slice(after)];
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

  const send = async (fills: IbSettleFillInput[]) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const booked = await withAccept((acceptCycleEnd) => ibApi.settleByHand(runId, date, fills, { acceptCycleEnd }));
      // Cancelled at the warning: nothing was booked.
      if (booked === null) return;
      onSaved({ resent: booked.resent, delivered: booked.delivered });
      onClose();
    } catch (err) {
      // Anything but a refusal may have booked the day, and two refusals say the page is stale: the page re-reads behind the
      // dialog, which stays open with the error.
      if (needsReread(err)) onSaved({ resent: false, delivered: false });
      setError(ibWriteErrorText(err, t));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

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
        <Modal title={title} onClose={onClose} closeOnEscape={false} dismissible={!busy}>
          <div className="space-y-3">
            <p className="text-sm">{t('ib.assumed.bookNothingConfirm', { date })}</p>
            {errorLine}
            <div className="flex justify-end gap-2">
              <Button disabled={busy} onClick={back}>
                {t('cancel')}
              </Button>
              <Button variant="primary" busy={busy} onClick={() => void send([])}>
                {t('confirm')}
              </Button>
            </div>
          </div>
        </Modal>
        {cycleEndDialog}
      </>
    );
  }

  return (
    <>
      <Modal title={title} onClose={onClose} wide closeOnEscape={false} dismissible={!busy}>
        <form onSubmit={submit} className="space-y-3">
          <p className="text-sm text-muted-foreground">{t('ib.assumed.dialogHint')}</p>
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
          {uncertain.length > 0 && (
            <TableWrap>
              <thead>
                <tr>
                  <IbOrderHeads />
                  <Th>
                    <span className="sr-only">{t('ib.assumed.tick')}</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {uncertain.map((row, i) => (
                  <tr key={i} data-testid={`ibAssumedUncertain-${i}`}>
                    <IbOrderCells order={row} />
                    <Td>
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          data-testid={`ibAssumedTick-${i}`}
                          checked={lines.some((line) => line.uncertain === i)}
                          onChange={(e) => tick(i, e.target.checked)}
                        />
                        {t('ib.assumed.tick')}
                      </label>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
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
    </>
  );
}
