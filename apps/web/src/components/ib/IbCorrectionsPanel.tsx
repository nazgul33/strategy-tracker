// Corrections tab of an IB run: splits, share and price fixes and cash adjustments, newest first. They cannot be edited;
// the answer to a recorded split can be taken back. A cash adjustment is offered only before the cycle's first buy.
import { ibApi } from '../../api.ib';
import type { IbExpectedSplitDto } from '../../api.ib.types';
import { errorText } from '../../errortext';
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import { useAsync } from '../hooks';
import type { SplitNote } from '../TodayAnswerNote';
import { Button, EmptyNote, ErrorNote, Modal, Spinner, TableWrap, Td, Th } from '../ui';
import { VrPanelState } from '../vr/VrPanelState';
import { IbCashDialog } from './IbCashDialog';
import { IbSplitDialog } from './IbSplitDialog';
import { correctionKindText, correctionSetText } from './ibEntryText';
import { useConfirmAction } from './useConfirmAction';

export interface IbCorrectionsPanelProps {
  runId: number;
  costPpm: number;
  today: string;
  /** The run detail's `cashAdjustable`: the latest cycle has no buy yet. */
  cashAdjustable: boolean;
  /** The start date of the current cycle, shown in the cash dialog. */
  cycleStart: string;
  /** Reads the run again; the take-back stays busy until it has resolved. */
  onChanged: () => Promise<void>;
  /** The split the calendar lists and nothing has answered: "enter a split" opens filled in with its day and ratio. */
  expectedSplit?: IbExpectedSplitDto | null;
  /** A closed run takes no split entry; its cash button follows `cashAdjustable`, which is false for it. */
  closed?: boolean;
  /** What an entry that resumed the run did about today's orders. */
  onNote?: (note: SplitNote) => void;
}

type Open = 'cash' | 'split' | { takeBack: number };

export function IbCorrectionsPanel({ runId, today, cashAdjustable, cycleStart, onChanged, expectedSplit = null, closed = false, onNote }: IbCorrectionsPanelProps) {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => ibApi.listCorrections(runId), [runId]);
  const {
    open,
    ask: setOpen,
    busy,
    error: takeBackError,
    done,
    run,
  } = useConfirmAction<Open>(
    () => {
      void reload();
      return onChanged();
    },
    (err) => errorText(err, t, 'ibErr'),
  );
  const takeBackId = open !== null && typeof open === 'object' ? open.takeBack : null;
  const askTakeBack = (id: number | null) => setOpen(id === null ? null : { takeBack: id });
  const takeBack = (correctionId: number) => run(() => ibApi.removeCorrection(runId, correctionId));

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
            <Th className="text-right">{t('fillColActions')}</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id}>
              <Td className="whitespace-nowrap tabular-nums">{isoDate(c.effectiveOn)}</Td>
              <Td>{correctionKindText(t, c.kind)}</Td>
              <Td className="tabular-nums">
                <span className="whitespace-nowrap">{correctionSetText(t, c)}</span>
                {c.ratioMismatch && c.recordedRatio !== null && (
                  <p data-testid={`ibCorrMismatch-${c.id}`} className="text-xs text-warning">
                    {t('ib.corrRatioMismatch', { num: c.recordedRatio.ratioNum, den: c.recordedRatio.ratioDen })}
                  </p>
                )}
              </Td>
              <Td>{c.note === null || c.note === '' ? '—' : c.note}</Td>
              <Td className="text-right">
                {c.answersSplit && (
                  <Button data-testid={`ibCorrTakeBack-${c.id}`} onClick={() => askTakeBack(c.id)}>
                    {t('ib.corrTakeBack')}
                  </Button>
                )}
              </Td>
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
          {cashAdjustable && (
            <Button data-testid="ibCorrCash" onClick={() => setOpen('cash')}>
              {t('ib.corrCash')}
            </Button>
          )}
          {!closed && (
            <Button data-testid="ibCorrSplit" onClick={() => setOpen('split')}>
              {t('ib.corrSplit')}
            </Button>
          )}
        </div>
      </div>
      {body()}
      {open === 'cash' && <IbCashDialog runId={runId} cycleStart={cycleStart} onClose={() => setOpen(null)} onSaved={() => void done()} />}
      {open === 'split' && (
        <IbSplitDialog
          {...dialogProps}
          hold={null}
          initial={expectedSplit === null ? undefined : { effectiveOn: expectedSplit.effectiveOn, ratioNum: expectedSplit.numerator, ratioDen: expectedSplit.denominator }}
          onDone={(answer) => {
            if (answer !== undefined) onNote?.({ today: answer });
            return done();
          }}
        />
      )}
      {takeBackId !== null && (
        <Modal title={t('ib.corrTakeBack')} onClose={() => askTakeBack(null)} closeOnEscape={false} dismissible={!busy}>
          <div className="space-y-3">
            {takeBackError !== null && <ErrorNote message={takeBackError} />}
            <p className="text-sm">{t('ib.corrTakeBackConfirm')}</p>
            <div className="flex justify-end gap-2">
              <Button disabled={busy} onClick={() => askTakeBack(null)}>
                {t('cancel')}
              </Button>
              <Button variant="primary" busy={busy} onClick={() => void takeBack(takeBackId)}>
                {t('confirm')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
