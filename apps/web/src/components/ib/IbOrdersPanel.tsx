// "Orders for <date>": the day's orders (or why there are none), their warnings and explanation, and the Resend and
// Save-to-log buttons.
import { useState } from 'react';

import { ibApi } from '../../api.ib';
import type { IbOrderDto, IbRunDetailDto } from '../../api.ib.types';
import { errorText } from '../../errortext';
import { isoDate, priceUsd } from '../../format';
import { useT } from '../../i18n';
import { Button, EmptyNote, ErrorNote, SectionTitle, TableWrap, Td, Th } from '../ui';
import { IbExplain } from './IbExplain';
import { orderTypeText, remarkText, rowKindText, warningText } from './ibText';

const BLOCKED_KEY = { paused: 'ib.blocked.paused', 'no-close': 'ib.blocked.noClose', 'no-funds': 'ib.blocked.noFunds' } as const;
const NUM = 'text-right tabular-nums';

function OrderRow({ order }: { order: IbOrderDto }) {
  const t = useT();
  return (
    <tr data-testid="ibOrderRow">
      <Td>{t(order.side === 'buy' ? 'orderSideBuy' : 'orderSideSell')}</Td>
      <Td>{orderTypeText(t, order.type)}</Td>
      <Td className={NUM}>{order.shares}</Td>
      <Td className={NUM}>{order.price === null ? t('ib.priceMoc') : priceUsd(order.price)}</Td>
      <Td>{rowKindText(t, order.kind)}</Td>
      <Td>{order.remarks.map((r) => remarkText(t, r)).join('; ')}</Td>
    </tr>
  );
}

export function IbOrdersPanel({ detail }: { detail: IbRunDetailDto }) {
  const t = useT();
  const { plan } = detail;
  const runId = detail.run.id;
  const [busy, setBusy] = useState<'send' | 'save' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = async (sendNow: boolean) => {
    setBusy(sendNow ? 'send' : 'save');
    setNote(null);
    setError(null);
    try {
      const res = await ibApi.resend(runId, sendNow);
      setNote(t(res.sent ? 'ib.resendSent' : sendNow ? 'ib.resendNoSend' : 'ib.resendSaved', { id: res.logId }));
    } catch (err) {
      setError(errorText(err, t, 'ibErr'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div data-testid="ibOrdersPanel" className="space-y-3">
      <SectionTitle>{t('ib.ordersFor', { date: isoDate(plan.date) })}</SectionTitle>
      {plan.provisional && (
        <p data-testid="ibProvisional" className="rounded border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
          {t('ib.provisional')}
        </p>
      )}
      {plan.blocked !== null ? (
        <p data-testid="ibBlocked" className="text-sm">
          {t(BLOCKED_KEY[plan.blocked])}
        </p>
      ) : (
        <>
          {plan.orders.length === 0 ? (
            <EmptyNote>
              <span data-testid="ibNoOrders">{t('ib.noOrders')}</span>
            </EmptyNote>
          ) : (
            <TableWrap>
              <thead>
                <tr>
                  <Th>{t('orderColSide')}</Th>
                  <Th>{t('ib.colType')}</Th>
                  <Th className="text-right">{t('ib.colShares')}</Th>
                  <Th className="text-right">{t('fillColPrice')}</Th>
                  <Th>{t('ib.colKind')}</Th>
                  <Th>{t('ib.colRemarks')}</Th>
                </tr>
              </thead>
              <tbody>
                {plan.orders.map((order, i) => (
                  <OrderRow key={i} order={order} />
                ))}
              </tbody>
            </TableWrap>
          )}
          {plan.warnings.length > 0 && (
            <ul data-testid="ibWarnings" className="list-disc space-y-1 pl-5 text-sm text-warning">
              {plan.warnings.map((w) => (
                <li key={w}>{warningText(t, w)}</li>
              ))}
            </ul>
          )}
          <section>
            <h3 data-testid="ibExplainTitle" className="mb-2 text-sm font-semibold">
              {t('ib.explainTitle')}
            </h3>
            <IbExplain steps={plan.explain} />
          </section>
          <div className="flex flex-wrap items-center gap-2">
            <Button busy={busy === 'send'} disabled={busy !== null} onClick={() => void send(true)}>
              {t('ib.resend')}
            </Button>
            {plan.provisional && (
              <Button busy={busy === 'save'} disabled={busy !== null} onClick={() => void send(false)}>
                {t('ib.saveToLog')}
              </Button>
            )}
          </div>
          {note !== null && (
            <p data-testid="ibResendNote" role="status" className="text-sm text-positive">
              {note}
            </p>
          )}
          {error !== null && <ErrorNote message={error} />}
        </>
      )}
    </div>
  );
}
