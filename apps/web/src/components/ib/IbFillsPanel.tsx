// Fills tab of an IB run: the fills newest first, with add, edit and delete.
import { useState } from 'react';

import { ibApi } from '../../api.ib';
import type { IbAssumedDayDto, IbCycleDto, IbEarlyDto, IbFillDto, IbOrderDto, IbTakeProfitType } from '../../api.ib.types';
import { centsUsd, isoDate, priceUsd } from '../../format';
import { useT } from '../../i18n';
import { useAsync } from '../hooks';
import { readPriceUsd } from '../pending/pendingText';
import { Badge, Button, EmptyNote, Spinner, TableWrap, Td, Th } from '../ui';
import { VrPanelState } from '../vr/VrPanelState';
import { IbFillDialog } from './IbFillDialog';
import type { IbFillResult } from './useFillWrite';
import { fillKindText } from './ibEntryText';
import type { IbWarnDay } from './ibFillWarning';

export interface IbFillsPanelProps {
  runId: number;
  /** The fee rate of the current cycle. */
  costPpm: number;
  /** The default trade date of a new fill (from the server). */
  fillDate: string;
  /** The unsettled days a typed fill would settle, handed to the fill dialog. */
  warnDays?: IbWarnDay[];
  /** The days whose take-profit is assumed early, handed to the fill dialog's warning. */
  early?: IbEarlyDto[];
  /** The open assumed days, handed to the fill dialog's warning for a take-profit typed against another filled order. */
  assumedDays?: IbAssumedDayDto[];
  /** The orders of the order day and of the day not counted yet, handed to the same warning for a take-profit typed on a day with no assumed day. */
  orderDays?: { date: string; orders: IbOrderDto[] }[];
  /** The days that only booked fills keep settled, handed to the fill dialog's warning for a fill that alone settles its day. */
  settledByFills?: { date: string; fillIds: number[] }[];
  /** The run's take-profit type: the fill dialog has its "Filled after the close" box only for `normal`. */
  takeProfitType: IbTakeProfitType;
  onChanged: () => void;
}

const NUM = 'text-right tabular-nums';

export function IbFillsPanel({ runId, costPpm, fillDate, warnDays, early, assumedDays, orderDays, settledByFills, takeProfitType, onChanged }: IbFillsPanelProps) {
  const t = useT();
  const { data, error, loading, reload } = useAsync(async () => {
    // The cycles only mark fills of earlier ones and give an edit its own cycle's fee rate; the list stands without them.
    const [fills, cycles] = await Promise.all([ibApi.listFills(runId), ibApi.listCycles(runId).catch((): IbCycleDto[] => [])]);
    return { fills, cycles };
  }, [runId]);
  const [dialog, setDialog] = useState<{ fill?: IbFillDto; deleting?: boolean } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const body = () => {
    if (loading) return <Spinner />;
    if (error) return <VrPanelState error={error} onRetry={() => void reload()} />;
    const fills = data?.fills ?? [];
    const cycles = data?.cycles ?? [];
    const current = Math.max(0, ...(cycles.length > 0 ? cycles.map((c) => c.seq) : fills.map((f) => f.cycleSeq)));
    return (
      <>
        {notice !== null && (
          <p data-testid="ibFillsNotice" role="status" className="mb-3 rounded border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
            {notice}
          </p>
        )}
        <div className="mb-3 flex justify-end">
          <Button variant="primary" data-testid="ibAddFill" onClick={() => { setNotice(null); setDialog({}); }}>
            {t('dialog.addFill')}
          </Button>
        </div>
        {fills.length === 0 ? (
          <EmptyNote>{t('fillEmpty')}</EmptyNote>
        ) : (
          <TableWrap>
            <thead>
              <tr>
                <Th>{t('ib.colDate')}</Th>
                <Th>{t('fillColSide')}</Th>
                <Th className="text-right">{t('ib.colQty')}</Th>
                <Th className="text-right">{t('fillColPrice')}</Th>
                <Th className="text-right">{t('fillColFee')}</Th>
                <Th className="text-right">{t('ib.colOrderPrice')}</Th>
                <Th>{t('ib.colKind')}</Th>
                <Th>{t('ib.colPlace')}</Th>
                <Th className="text-right">{t('fillColActions')}</Th>
              </tr>
            </thead>
            <tbody>
              {fills.map((f) => (
                <tr key={f.id}>
                  <Td className="whitespace-nowrap tabular-nums">
                    {isoDate(f.filledOn)}
                    {f.cycleSeq !== current && (
                      <>
                        {' '}
                        <span title={t('ib.fillCycleHint')}>
                          <Badge tone="warning">{t('ib.fillCycle', { seq: f.cycleSeq })}</Badge>
                        </span>
                      </>
                    )}
                  </Td>
                  <Td>
                    <Badge tone={f.side === 'buy' ? 'info' : 'primary'}>{t(f.side === 'buy' ? 'orderSideBuy' : 'orderSideSell')}</Badge>
                    {f.source !== 'manual' && (
                      <>
                        {' '}
                        <span data-testid={`ibFillSource-${f.id}`}>
                          <Badge tone={f.source === 'assumed' ? 'warning' : 'success'}>{t(`ib.fillSource.${f.source}`)}</Badge>
                        </span>
                      </>
                    )}
                  </Td>
                  <Td className={NUM}>{f.shares}</Td>
                  <Td className={NUM}>{priceUsd(f.price)}</Td>
                  <Td className={NUM}>{centsUsd(f.fee)}</Td>
                  <Td className={NUM}>{f.orderPrice === null ? '' : readPriceUsd(f.orderPrice)}</Td>
                  <Td>{fillKindText(t, f.orderKind)}</Td>
                  <Td className={f.dayPart === 'close' ? 'whitespace-nowrap text-muted-foreground' : 'whitespace-nowrap'}>
                    <span data-testid={`ibFillPlace-${f.id}`}>{t(`ib.fillPlace.${f.dayPart}`)}</span>
                  </Td>
                  <Td className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button data-testid={`ibFillEdit-${f.id}`} onClick={() => { setNotice(null); setDialog({ fill: f }); }}>
                        {t('fillEdit')}
                      </Button>
                      <Button data-testid={`ibFillDelete-${f.id}`} onClick={() => { setNotice(null); setDialog({ fill: f, deleting: true }); }}>
                        {t('dialog.delete')}
                      </Button>
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </>
    );
  };

  const feeRate = (fill?: IbFillDto): number =>
    (fill === undefined ? undefined : data?.cycles.find((c) => c.seq === fill.cycleSeq)?.costPpm) ?? costPpm;

  return (
    <div data-testid="ibFillsPanel" data-run-id={runId}>
      {body()}
      {dialog && (
        <IbFillDialog
          runId={runId}
          costPpm={feeRate(dialog.fill)}
          fillDate={fillDate}
          fill={dialog.fill}
          warnDays={warnDays}
          early={early}
          assumedDays={assumedDays}
          orderDays={orderDays}
          settledByFills={settledByFills}
          takeProfitType={takeProfitType}
          startOnDelete={dialog.deleting}
          onClose={() => setDialog(null)}
          onSaved={(result?: IbFillResult) => {
            setNotice(result?.cycleContinues === true ? t('ib.fill.alsoContinues') : null);
            void reload();
            onChanged();
          }}
        />
      )}
    </div>
  );
}
