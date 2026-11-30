// "Edit and book" for one assumed day of an IB run: the fills the close implies as editable lines, the uncertain orders
// to tick, and "Book", which settles the day with the lines as they stand. With no line it records that nothing filled.
import { useRef, useState, type FormEvent } from 'react';

import { ibApi } from '../../api.ib';
import type { IbAssumedDayDto, IbAssumedRowDto, IbSettleFillInput, IbSide } from '../../api.ib.types';
import { autoFeeUsd } from '../../autofee';
import { errorText } from '../../errortext';
import { centsToUsdText, isoDate, priceInputValue } from '../../format';
import { useT } from '../../i18n';
import { Button, Input, Modal, Select, TableWrap, Td, Th } from '../ui';
import { IB_ORDER_KINDS } from './ibEntryText';
import { ibFillChecks } from './ibFillChecks';
import { IbOrderCells, IbOrderHeads } from './IbOrderTable';
import { rowKindText } from './ibText';

export interface IbAssumedDialogProps {
  runId: number;
  day: IbAssumedDayDto;
  /** The fee rate of the day's cycle: the fee of a line the owner adds or changes. */
  costPpm: number;
  onClose: () => void;
  onSaved: () => void;
}

interface Line {
  id: number;
  side: IbSide;
  shares: string;
  price: string;
  fee: string;
  /** A typed fee stays; until then the fee follows the shares and the price. */
  feeTouched: boolean;
  orderKind: string;
  /** The uncertain order this line was ticked from. */
  uncertain?: number;
}

type LineText = Pick<Line, 'side' | 'shares' | 'price' | 'fee' | 'orderKind'>;

const EMPTY_LINE: LineText = { side: 'buy', shares: '', price: '', fee: '', orderKind: '' };

export function IbAssumedDialog({ runId, day, costPpm, onClose, onSaved }: IbAssumedDialogProps) {
  const t = useT();
  const nextId = useRef(0);
  const newLine = (text: LineText, uncertain?: number): Line => ({ id: nextId.current++, feeTouched: false, uncertain, ...text });
  const orderLine = (row: IbAssumedRowDto, price: string | null, fee: string): LineText => ({
    side: row.side,
    shares: String(row.shares),
    price: priceInputValue(price),
    fee,
    orderKind: row.kind,
  });

  const uncertain = day.rows.filter((row) => row.outcome === 'uncertain');
  const [lines, setLines] = useState<Line[]>(() =>
    day.rows.filter((row) => row.outcome === 'filled').map((row) => newLine(orderLine(row, row.fillPrice, centsToUsdText(row.feeCents)))),
  );
  const [step, setStep] = useState<'form' | 'nothing'>('form');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [badLine, setBadLine] = useState<number | null>(null);
  const date = isoDate(day.date);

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
      return [...others, newLine({ ...at, fee: autoFeeUsd(at.shares, at.price, costPpm) }, index)];
    });

  // The fills to send, or the first line that fails a client check with its message.
  const checked = (): IbSettleFillInput[] | { line: number; error: string } => {
    const fills: IbSettleFillInput[] = [];
    for (const line of lines) {
      const result = ibFillChecks(t, { side: line.side, shares: line.shares, price: line.price, fee: line.fee, filledOn: date });
      if ('error' in result) return { line: line.id, error: result.error };
      const { side, shares, price, fee } = result.value;
      fills.push({ side, shares, price, fee, ...(line.orderKind === '' ? {} : { orderKind: line.orderKind }) });
    }
    return fills;
  };

  const send = async (fills: IbSettleFillInput[]) => {
    setBusy(true);
    setError(null);
    try {
      await ibApi.settleByHand(runId, date, fills);
      onSaved();
      onClose();
    } catch (err) {
      setError(errorText(err, t, 'ibErr'));
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBadLine(null);
    if (lines.length === 0) return setStep('nothing');
    const fills = checked();
    if (!Array.isArray(fills)) {
      setBadLine(fills.line);
      return setError(fills.error);
    }
    void send(fills);
  };

  const errorLine = error !== null && (
    <p data-testid="error" className="text-sm text-red-600 dark:text-red-400">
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
    );
  }

  return (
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
                <Th />
              </tr>
            </thead>
            <tbody>
              {lines.map((line, i) => (
                <tr
                  key={line.id}
                  data-testid="ibAssumedLine"
                  aria-invalid={line.id === badLine || undefined}
                  className={line.id === badLine ? 'bg-destructive/10' : undefined}
                >
                  <Td>
                    <Select
                      data-testid={`ibAssumedSide-${i}`}
                      aria-label={t('manualSide')}
                      value={line.side}
                      onChange={(e) => change(line.id, { side: e.target.value as IbSide })}
                    >
                      <option value="buy">{t('orderSideBuy')}</option>
                      <option value="sell">{t('orderSideSell')}</option>
                    </Select>
                  </Td>
                  <Td>
                    <Input
                      data-testid={`ibAssumedShares-${i}`}
                      aria-label={t('manualQty')}
                      className="w-20"
                      value={line.shares}
                      onChange={(e) => change(line.id, { shares: e.target.value })}
                      inputMode="numeric"
                      required
                    />
                  </Td>
                  <Td>
                    <Input
                      data-testid={`ibAssumedPrice-${i}`}
                      aria-label={t('manualPrice')}
                      className="w-28"
                      value={line.price}
                      onChange={(e) => change(line.id, { price: e.target.value })}
                      inputMode="decimal"
                      required
                    />
                  </Td>
                  <Td>
                    <Input
                      data-testid={`ibAssumedFee-${i}`}
                      aria-label={t('manualFee')}
                      className="w-20"
                      value={line.fee}
                      onChange={(e) => change(line.id, { fee: e.target.value })}
                      inputMode="decimal"
                    />
                  </Td>
                  <Td>
                    <Select
                      data-testid={`ibAssumedKind-${i}`}
                      aria-label={t('ib.fill.kind')}
                      value={line.orderKind}
                      onChange={(e) => change(line.id, { orderKind: e.target.value })}
                    >
                      <option value="">{t('ib.fill.kindNone')}</option>
                      {IB_ORDER_KINDS.map((kind) => (
                        <option key={kind} value={kind}>
                          {rowKindText(t, kind)}
                        </option>
                      ))}
                    </Select>
                  </Td>
                  <Td className="text-right">
                    <Button data-testid={`ibAssumedRemove-${i}`} onClick={() => setLines((all) => all.filter((x) => x.id !== line.id))}>
                      {t('dialog.delete')}
                    </Button>
                  </Td>
                </tr>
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
                <Th />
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
  );
}
