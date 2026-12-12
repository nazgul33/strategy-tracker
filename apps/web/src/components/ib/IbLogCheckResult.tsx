// The answer of "Check against current books": no difference, or the fields that moved and, when the orders changed, the
// logged and the recomputed order tables next to each other.
import type { IbLogCheckDto, IbLogDto, IbOrderDto } from '../../api.ib.types';
import { useT } from '../../i18n';
import { EmptyNote, TableWrap, Td, Th } from '../ui';
import { IbOrderTable } from './IbOrderTable';
import { assumedSplitTexts, checkFieldText, checkValueText } from './ibEntryText';

function Orders({ title, orders, testId, emptyKey }: { title: string; orders: IbOrderDto[]; testId: string; emptyKey: string }) {
  const t = useT();
  return (
    <section className="space-y-1">
      <h4 className="text-sm font-semibold">{title}</h4>
      {orders.length === 0 ? <EmptyNote>{t(emptyKey)}</EmptyNote> : <IbOrderTable orders={orders} testId={testId} />}
    </section>
  );
}

/** `loggedShown`: the entry above shows its logged orders already, so the comparison gives only the orders now. */
export function IbLogCheckResult({ entry, check, loggedShown = false }: { entry: IbLogDto; check: IbLogCheckDto; loggedShown?: boolean }) {
  const t = useT();
  const assumedNow = assumedSplitTexts(t, check.now.assumedSplits);
  if (check.same) {
    return (
      <p data-testid="ibCheckResult" className="text-sm text-positive">
        {t('ib.logCheckSame')}
      </p>
    );
  }
  return (
    <div data-testid="ibCheckResult" className="space-y-3">
      {check.fields.length > 0 && (
        <section className="space-y-1">
          <p className="text-sm">{t('ib.logCheckChanged')}</p>
          <div data-testid="ibCheckFields">
            <TableWrap>
              <thead>
                <tr>
                  <Th>{t('ib.colField')}</Th>
                  <Th>{t('ib.colLogged')}</Th>
                  <Th>{t('ib.colNow')}</Th>
                </tr>
              </thead>
              <tbody>
                {check.fields.map((f) => (
                  <tr key={f.field}>
                    <Td>{checkFieldText(t, f.field)}</Td>
                    <Td className="tabular-nums">{checkValueText(t, f.field, f.logged, entry.state.reverseDay)}</Td>
                    <Td className="tabular-nums">{checkValueText(t, f.field, f.now, check.now.reverseDay)}</Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          </div>
        </section>
      )}
      {check.ordersChanged && (
        <section className="space-y-3">
          <p className="text-sm">{t('ib.logOrdersChanged')}</p>
          <div className={loggedShown ? undefined : 'grid gap-4 lg:grid-cols-2'}>
            {!loggedShown && <Orders title={t('ib.logLoggedOrders')} orders={entry.orders} testId="ibCheckLogged" emptyKey="ib.logNoOrders" />}
            <div className="space-y-2">
              <Orders title={t('ib.logNowOrders')} orders={check.now.orders} testId="ibCheckNow" emptyKey="ib.logNoOrdersNow" />
              {assumedNow.length > 0 && (
                <div data-testid="ibCheckNowAssumedSplits" className="space-y-1 text-sm tabular-nums text-warning">
                  {assumedNow.map((text) => (
                    <p key={text}>{text}</p>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
