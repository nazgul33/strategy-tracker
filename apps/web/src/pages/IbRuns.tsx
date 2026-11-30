// IB runs list: every Infinite Buying run with its books and today's mode, and the "New IB run" dialog.
import { useState } from 'react';

import { ibApi } from '../api.ib';
import { useAsync } from '../components/hooks';
import { IbCreateForm } from '../components/ib/IbCreateForm';
import { countText } from '../components/ib/ibAssumedText';
import { modeText } from '../components/ib/ibText';
import { Badge, Button, Card, EmptyNote, ErrorNote, Modal, Spinner, TableWrap, Td, Th } from '../components/ui';
import { centsUsd } from '../format';
import { useT } from '../i18n';
import { enumLabelKey, runStatusTone } from '../viewmodels';

export function IbRunsPage() {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => ibApi.listRuns(), []);
  const [showNew, setShowNew] = useState(false);
  const [created, setCreated] = useState(false);
  const runs = data ?? [];

  // A run created in the dialog is not in the list yet, however the dialog is closed.
  const closeNew = () => {
    setShowNew(false);
    if (created) void reload();
    setCreated(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t('ib.runsTitle')}</h1>
        <Button variant="primary" onClick={() => setShowNew(true)}>
          {t('ib.new')}
        </Button>
      </div>

      <Card>
        {loading ? (
          <Spinner />
        ) : error ? (
          <div className="flex items-center gap-3">
            <ErrorNote message={error} />
            <Button onClick={() => void reload()}>{t('retry')}</Button>
          </div>
        ) : runs.length === 0 ? (
          <EmptyNote>{t('ib.empty')}</EmptyNote>
        ) : (
          <TableWrap>
            <thead>
              <tr>
                <Th>{t('ib.colName')}</Th>
                <Th>{t('ib.colStatus')}</Th>
                <Th className="text-right">{t('ib.colCycle')}</Th>
                <Th>{t('ib.colMode')}</Th>
                <Th className="text-right">{t('ib.colT')}</Th>
                <Th className="text-right">{t('ib.colShares')}</Th>
                <Th className="text-right">{t('ib.colCash')}</Th>
                <Th className="text-right">{t('ib.colValue')}</Th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} className="hover:bg-muted/50">
                  <Td>
                    <a href={`#/ib/${r.id}`} className="font-medium text-primary hover:underline">
                      {r.name}
                    </a>
                    <div className="font-mono text-[11px] text-muted-foreground">{r.ticker}</div>
                  </Td>
                  <Td>
                    <span className="inline-flex flex-wrap items-center gap-1">
                      <Badge tone={runStatusTone(r.status)}>{t(enumLabelKey('status', r.status))}</Badge>
                      {r.holdReason !== null && <Badge tone="warning">{t('ib.splitCheck')}</Badge>}
                      {r.pendingCount > 0 && (
                        <a href={`#/ib/${r.id}?tab=pending`} data-testid={`ibRunPending-${r.id}`} className="hover:underline">
                          <Badge tone="warning">{countText(t, 'ib.pendingRunLine', r.pendingCount)}</Badge>
                        </a>
                      )}
                      {r.waitingCount > 0 && (
                        <a href={`#/ib/${r.id}?tab=pending`} data-testid={`ibRunWaiting-${r.id}`} className="hover:underline">
                          <Badge tone="warning">{countText(t, 'ib.waitingRunLine', r.waitingCount)}</Badge>
                        </a>
                      )}
                    </span>
                  </Td>
                  <Td className="text-right tabular-nums">{r.cycleSeq}</Td>
                  <Td>{modeText(t, r.kind, r.reverseDay)}</Td>
                  <Td className="text-right tabular-nums">{r.t}</Td>
                  <Td className="text-right tabular-nums">{r.shares}</Td>
                  <Td className="text-right tabular-nums">{centsUsd(r.cashCents)}</Td>
                  <Td className="text-right tabular-nums">{centsUsd(r.valueCents)}</Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>

      {showNew && (
        <Modal title={t('ib.new')} onClose={closeNew} closeOnEscape={false}>
          <IbCreateForm onRunCreated={() => setCreated(true)} onCreated={closeNew} onCancel={closeNew} />
        </Modal>
      )}
    </div>
  );
}
