// Cash tab of a VR run: the cash movements newest first, with add, edit and delete.
import { useState } from 'react';
import { runSplitsApi } from '../../api.runsplits';
import { vrApi } from '../../api.vr';
import type { VrCashDto } from '../../api.vr.types';
import type { RunSplitAnswerDto } from '../../api.runsplits.types';
import { isoDate, signedCentsUsd } from '../../format';
import { useT } from '../../i18n';
import { enumLabelKey } from '../../viewmodels';
import { useAsync } from '../hooks';
import { Badge, Button, EmptyNote, Spinner, TableWrap, Td, Th } from '../ui';
import { VrCashDialog } from './VrCashDialog';
import { VrEntryDate, type VrPanelProps } from './VrFillsPanel';
import { VrPanelState } from './VrPanelState';

type CashRow = { move: VrCashDto } | { split: RunSplitAnswerDto };

/** Split answers that paid cash in lieu, as read-only rows placed among the movements (newest first, the movements keep their order). */
function withSplitRows(moves: VrCashDto[], answers: RunSplitAnswerDto[]): CashRow[] {
  const rows: CashRow[] = moves.map((move) => ({ move }));
  const paid = answers.filter((a) => a.kind !== 'none' && a.cashInLieuCents !== 0);
  for (const split of [...paid].sort((a, b) => b.effectiveOn.localeCompare(a.effectiveOn))) {
    const at = rows.findIndex((row) => 'move' in row && row.move.movedOn < split.effectiveOn);
    rows.splice(at === -1 ? rows.length : at, 0, { split });
  }
  return rows;
}

export function VrCashPanel({ runId, today, onChanged, closed = false }: VrPanelProps) {
  const t = useT();
  // A movement carries its cycle's row id; the cycles give the number to show.
  const { data, error, loading, reload } = useAsync(
    () =>
      Promise.all([
        vrApi.listCash(runId),
        vrApi.listCycles(runId),
        // The split rows are an addition: a failed read (null) leaves the movements as they are and adds a note.
        runSplitsApi.get(runId).then(
          (view) => view.answers,
          () => null,
        ),
      ]),
    [runId],
  );
  const [dialog, setDialog] = useState<{ move?: VrCashDto; deleting?: boolean } | null>(null);

  const body = () => {
    if (loading) return <Spinner />;
    if (error) return <VrPanelState error={error} onRetry={() => void reload()} />;
    const [moves, cycles, answers] = data ?? [[], [], []];
    const rows = withSplitRows(moves, answers ?? []);
    const seqById = new Map(cycles.map((c) => [c.id, c.seq]));
    const cycleText = (m: VrCashDto) => {
      const seq = m.cycleId === null ? undefined : seqById.get(m.cycleId);
      return seq === undefined ? '' : t('vr.cycleNo', { seq });
    };
    return (
      <>
        {!closed && (
          <div className="mb-3 flex justify-end">
            <Button variant="primary" data-testid="vrAddCash" onClick={() => setDialog({})}>
              {t('vr.addCash')}
            </Button>
          </div>
        )}
        {rows.length === 0 ? (
          <EmptyNote>{t('vr.cashEmpty')}</EmptyNote>
        ) : (
          <TableWrap>
            <thead>
              <tr>
                <Th>{t('vr.colDate')}</Th>
                <Th>{t('vr.colKind')}</Th>
                <Th className="text-right">{t('vr.colAmount')}</Th>
                <Th>{t('manualNote')}</Th>
                <Th>{t('vr.colCycle')}</Th>
                {!closed && <Th className="text-right">{t('fillColActions')}</Th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) =>
                'split' in row ? (
                  <tr key={`split-${row.split.id}`} data-testid={`vrCashSplit-${row.split.id}`}>
                    <Td className="whitespace-nowrap tabular-nums">{isoDate(row.split.effectiveOn)}</Td>
                    <Td>
                      <Badge tone="neutral">{t('vr.cashKindSplit')}</Badge>
                    </Td>
                    <Td className="text-right tabular-nums">{signedCentsUsd(row.split.cashInLieuCents)}</Td>
                    <Td>{t('vr.splitCashNote')}</Td>
                    <Td />
                    {!closed && <Td />}
                  </tr>
                ) : (
                  <tr key={row.move.id}>
                    <Td className="whitespace-nowrap tabular-nums">
                      <VrEntryDate date={row.move.movedOn} earlier={row.move.beforeCycle} />
                    </Td>
                    <Td>
                      <Badge tone="neutral">{t(enumLabelKey('vr.kind', row.move.kind))}</Badge>
                    </Td>
                    <Td className="text-right tabular-nums">{signedCentsUsd(row.move.amountCents)}</Td>
                    <Td>{row.move.note ?? ''}</Td>
                    <Td className="whitespace-nowrap">{cycleText(row.move)}</Td>
                    {!closed && (
                      <Td className="text-right">
                        <div className="flex justify-end gap-2">
                          <Button data-testid={`vrCashEdit-${row.move.id}`} onClick={() => setDialog({ move: row.move })}>
                            {t('fillEdit')}
                          </Button>
                          {row.move.kind !== 'open' && (
                            <Button
                              data-testid={`vrCashDelete-${row.move.id}`}
                              onClick={() => setDialog({ move: row.move, deleting: true })}
                            >
                              {t('dialog.delete')}
                            </Button>
                          )}
                        </div>
                      </Td>
                    )}
                  </tr>
                ),
              )}
            </tbody>
          </TableWrap>
        )}
        {answers === null && (
          <p className="mt-2 text-xs text-muted-foreground" data-testid="vrSplitCashReadFailed">
            {t('vr.splitCashReadFailed')}
          </p>
        )}
      </>
    );
  };

  return (
    <div data-testid="vrCashPanel" data-run-id={runId}>
      {body()}
      {dialog && (
        <VrCashDialog
          runId={runId}
          today={today}
          move={dialog.move}
          startOnDelete={dialog.deleting}
          onClose={() => setDialog(null)}
          onSaved={() => {
            void reload();
            onChanged();
          }}
        />
      )}
    </div>
  );
}
