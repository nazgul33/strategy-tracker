// The newest settle of an IB run (a "Filled as assumed", an "Edit and book", a typed or confirmed fill that settled a day, the end of a
// cycle) on the Pending tab: one line saying what it was and, while it can be taken back, the Undo button with its question. The panel
// holds the busy flag: the Undo does not start while a settle or a row action runs, and none of them starts while it runs.
import { useRef, useState } from 'react';
import { ibApi } from '../../api.ib';
import type { IbLastSettleDto } from '../../api.ib.settle.types';
import { errorText } from '../../errortext';
import { isoDate, nyDateTime } from '../../format';
import { useT } from '../../i18n';
import { Button, ErrorNote, Modal } from '../ui';

const HOW_KEY = { assumed: 'ib.undo.howAssumed', manual: 'ib.undo.howManual', close: 'ib.undo.howClose' } as const;
const BLOCKED_KEY = { 'ended-cycle': 'ib.undo.blocked.ended', 'later-entry': 'ib.undo.blocked.later' } as const;

export interface IbSettleUndoProps {
  runId: number;
  last: IbLastSettleDto;
  /** A settle, a row action or a read of the list runs: the button waits. */
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  /** The settle was undone; `resent` says whether the changed orders went to Telegram. The page reads the run again. */
  onDone: (result: { days: string[]; fills: number; resent: boolean }) => void;
  /** The Undo failed: what the page shows may be out of date, so it reads the run again. The worded error stays in the dialog. */
  onStale?: () => void;
}

export function IbSettleUndo({ runId, last, disabled, onBusyChange, onDone, onStale }: IbSettleUndoProps) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // `busy` is the state of the render a handler was made in; this also stops a second call made before the next render.
  const undoing = useRef(false);

  const days = last.days.map(isoDate).join(', ');
  const ask = (open: boolean) => {
    setError(null);
    setAsking(open);
  };

  const undo = async () => {
    if (undoing.current) return;
    undoing.current = true;
    setBusy(true);
    onBusyChange(true);
    setError(null);
    try {
      const result = await ibApi.undoSettle(runId, last.id);
      setAsking(false);
      onDone(result);
    } catch (err) {
      setError(errorText(err, t, 'ibErr'));
      onStale?.();
    } finally {
      undoing.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  };

  return (
    <div data-testid="ibSettleUndo" className="flex flex-wrap items-center gap-3 text-sm">
      <p data-testid="ibSettleUndoLine">
        {t('ib.undo.line', { how: t(HOW_KEY[last.how]), days, n: last.fills, time: nyDateTime(last.at) })}
      </p>
      {last.undoable ? (
        <Button data-testid="ibSettleUndoButton" disabled={disabled} onClick={() => ask(true)}>
          {t('ib.undo.button')}
        </Button>
      ) : (
        last.blockedBy !== null && (
          <p data-testid="ibSettleUndoBlocked" className="text-muted-foreground">
            {t(BLOCKED_KEY[last.blockedBy])}
          </p>
        )
      )}
      {asking && (
        <Modal title={t('ib.undo.title')} onClose={() => ask(false)} closeOnEscape={false} dismissible={!busy}>
          <div className="space-y-3">
            {error !== null && <ErrorNote message={error} />}
            <p className="text-sm">{t('ib.undo.body', { n: last.fills, days })}</p>
            <div className="flex justify-end gap-2">
              <Button data-testid="ibSettleUndoCancel" disabled={busy} onClick={() => ask(false)}>
                {t('cancel')}
              </Button>
              <Button data-testid="ibSettleUndoConfirm" variant="primary" busy={busy} onClick={() => void undo()}>
                {t('ib.undo.confirm')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
