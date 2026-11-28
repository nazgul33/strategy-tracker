// Corrections tab of an IB run: splits, share and price fixes and cash adjustments, newest first. They are append-only.
import { useState } from 'react';

import { ibApi } from '../../api.ib';
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import { useAsync } from '../hooks';
import { Button, EmptyNote, Spinner, TableWrap, Td, Th } from '../ui';
import { VrPanelState } from '../vr/VrPanelState';
import { IbCashDialog } from './IbCashDialog';
import { IbManualDialog } from './IbManualDialog';
import { IbSplitDialog } from './IbSplitDialog';
import { correctionKindText, correctionSetText } from './ibEntryText';

export interface IbCorrectionsPanelProps {
  runId: number;
  costPpm: number;
  today: string;
  onChanged: () => void;
}

type Open = 'cash' | 'split' | 'manual' | null;

export function IbCorrectionsPanel({ runId, today, onChanged }: IbCorrectionsPanelProps) {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => ibApi.listCorrections(runId), [runId]);
  const [open, setOpen] = useState<Open>(null);

  const done = () => {
    setOpen(null);
    void reload();
    onChanged();
  };

  const body = () => {
    if (loading) return <Spinner />;
    if (error) return <VrPanelState error={error} onRetry={() => void reload()} />;
    const rows = data ?? [];
    if (rows.length === 0) return <EmptyNote>{t('ib.corrEmpty')}</EmptyNote>;
    return (
      <TableWrap>
        <thead>
          <tr>
            <Th>{t('ib.colDate')}</Th>
            <Th>{t('ib.colCorrection')}</Th>
            <Th>{t('ib.colSetTo')}</Th>
            <Th>{t('manualNote')}</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id}>
              <Td className="whitespace-nowrap tabular-nums">{isoDate(c.effectiveOn)}</Td>
              <Td>{correctionKindText(t, c.kind)}</Td>
              <Td className="whitespace-nowrap tabular-nums">{correctionSetText(t, c)}</Td>
              <Td>{c.note === null || c.note === '' ? '—' : c.note}</Td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
    );
  };

  const dialogProps = { runId, today, onClose: () => setOpen(null) };

  return (
    <div data-testid="ibCorrectionsPanel" data-run-id={runId} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t('ib.corrAppendOnly')}</p>
        <div className="flex flex-wrap gap-2">
          <Button data-testid="ibCorrCash" onClick={() => setOpen('cash')}>
            {t('ib.corrCash')}
          </Button>
          <Button data-testid="ibCorrSplit" onClick={() => setOpen('split')}>
            {t('ib.corrSplit')}
          </Button>
          <Button data-testid="ibCorrManual" onClick={() => setOpen('manual')}>
            {t('ib.hold.fixShares')}
          </Button>
        </div>
      </div>
      {body()}
      {open === 'cash' && <IbCashDialog {...dialogProps} onSaved={done} />}
      {open === 'split' && <IbSplitDialog {...dialogProps} hold={null} onDone={done} />}
      {open === 'manual' && <IbManualDialog {...dialogProps} hold={null} onDone={done} />}
    </div>
  );
}
