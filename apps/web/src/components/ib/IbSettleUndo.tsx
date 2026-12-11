// The newest settle of an IB run (a "Filled as assumed", an "Edit and book", a typed or confirmed fill that settled a day, the end of a
// cycle) on the Pending tab: one line saying what it was and, while it can be taken back, the Undo button with its question. The panel
// holds the busy flag: the Undo does not start while a settle or a row action runs, and none of them starts while it runs.
import { useRef } from 'react';
import { ibApi } from '../../api.ib';
import type { IbLastSettleDto } from '../../api.ib.settle.types';
import { errorText } from '../../errortext';
import { isoDate, nyDateTime } from '../../format';
import { useT } from '../../i18n';
import { Button, Modal } from '../ui';
import type { IbResent } from './ibText';
import { useConfirmAction } from './useConfirmAction';

const HOW_KEY = { assumed: 'ib.undo.howAssumed', manual: 'ib.undo.howManual', close: 'ib.undo.howClose' } as const;
const BLOCKED_KEY = {
  'ended-cycle': 'ib.undo.blocked.ended',
  'later-entry': 'ib.undo.blocked.later',
  'ends-cycle': 'ib.undo.blocked.endsCycle',
  books: 'ib.undo.blocked.books',
} as const;

export interface IbSettleUndoProps {
  runId: number;
  last: IbLastSettleDto;
  /** A settle, a row action or a read of the list runs: the button waits. */
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  /** The settle was undone; `resent` and `delivered` say whether the changed orders were logged and whether Telegram got them. The page reads the run again. */
  onDone: (result: { days: string[]; fills: number } & IbResent) => void;
  /** The Undo failed: the dialog closes and the worded error goes to the page, which reads the run again (what it shows may be out of date). */
  onFailed?: (message: string) => void;
}

export function IbSettleUndo({ runId, last, disabled, onBusyChange, onDone, onFailed }: IbSettleUndoProps) {
  const t = useT();
  // The settle the question was opened for: a re-read that brings another one never makes the question act on it.
  // The page reads the run again by itself (`onDone`), so the hook has nothing to wait for.
  const { open: target, ask: setTarget, busy, run } = useConfirmAction<IbLastSettleDto>(
    async () => {},
    (err) => errorText(err, t, 'ibErr'),
  );
  // `busy` is the state of the render a handler was made in; this also stops a second call made before the next render.
  const undoing = useRef(false);

  const daysOf = (settle: IbLastSettleDto) => settle.days.map(isoDate).join(', ');

  const undo = async (settle: IbLastSettleDto) => {
    if (undoing.current) return;
    undoing.current = true;
    onBusyChange(true);
    try {
      await run(async () => {
        try {
          const result = await ibApi.undoSettle(runId, settle.id);
          setTarget(null);
          onDone(result);
        } catch (err) {
          setTarget(null);
          onFailed?.(errorText(err, t, 'ibErr'));
        }
        return false;
      });
    } finally {
      undoing.current = false;
      onBusyChange(false);
    }
  };

  return (
    <div data-testid="ibSettleUndo" className="flex flex-wrap items-center gap-3 text-sm">
      <p data-testid="ibSettleUndoLine">
        {t('ib.undo.line', { how: t(HOW_KEY[last.how]), days: daysOf(last), n: last.fills, time: nyDateTime(last.at) })}
      </p>
      {last.undoable ? (
        <Button data-testid="ibSettleUndoButton" disabled={disabled} onClick={() => setTarget(last)}>
          {t('ib.undo.button')}
        </Button>
      ) : (
        last.blockedBy !== null && (
          <p data-testid="ibSettleUndoBlocked" className="text-muted-foreground">
            {t(BLOCKED_KEY[last.blockedBy])}
          </p>
        )
      )}
      {target !== null && (
        <Modal title={t('ib.undo.title')} onClose={() => setTarget(null)} closeOnEscape={false} dismissible={!busy}>
          <div className="space-y-3">
            <p className="text-sm">{t('ib.undo.body', { n: target.fills, days: daysOf(target) })}</p>
            <div className="flex justify-end gap-2">
              <Button data-testid="ibSettleUndoCancel" disabled={busy} onClick={() => setTarget(null)}>
                {t('cancel')}
              </Button>
              <Button data-testid="ibSettleUndoConfirm" variant="primary" busy={busy} onClick={() => void undo(target)}>
                {t('ib.undo.confirm')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
