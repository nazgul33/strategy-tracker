import { useT } from '../../i18n';
import type { MovedFills } from './MoveFillsDialog';
import { MrRecalcSummary } from './RecalcSummary';
import { Button, Modal } from '../ui';

/** The result line of a move of fills (plus the cash adjustment line when the move booked one); OK acknowledges it. */
export function MrMoveFillsResult({ moved, onClose }: { moved: MovedFills; onClose: () => void }) {
  const t = useT();
  return (
    <Modal title={t('move.resultTitle')} onClose={onClose}>
      <div className="space-y-2" data-testid="moveResult">
        <p className="text-sm">{t(moved.moved === 1 ? 'move.resultOne' : 'move.result', { n: moved.moved, from: moved.from + 1, to: moved.to + 1 })}</p>
        {moved.deltaCents !== 0 && <MrRecalcSummary result={{ deltaCents: moved.deltaCents }} />}
      </div>
      <div className="mt-4 flex justify-end">
        <Button variant="primary" data-testid="moveResultOk" onClick={onClose}>
          {t('recalcDone.ok')}
        </Button>
      </div>
    </Modal>
  );
}
