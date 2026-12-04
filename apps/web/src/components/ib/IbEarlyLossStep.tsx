// The warning before a typed fill makes an early take-profit stop counting: the dates, Save anyway (Delete anyway) or Cancel.
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import { Button, Modal } from '../ui';

export function IbEarlyLossStep({
  dates,
  deleting,
  busy,
  onAccept,
  onCancel,
}: {
  dates: string[];
  deleting: boolean;
  busy: boolean;
  onAccept: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  return (
    <Modal title={t(deleting ? 'dialog.delete' : 'dialog.save')} onClose={onCancel} closeOnEscape={false} dismissible={!busy}>
      <div data-testid="ibEarlyLoss" className="space-y-3">
        <p role="status" className="rounded border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
          {t('ib.fill.earlyLost', { dates: dates.map(isoDate).join(', ') })}
        </p>
        <div className="flex justify-end gap-2">
          <Button disabled={busy} onClick={onCancel}>
            {t('cancel')}
          </Button>
          <Button variant="primary" data-testid="ibEarlyLossAccept" busy={busy} onClick={onAccept}>
            {t(deleting ? 'ib.fill.deleteAnyway' : 'ib.fill.saveAnyway')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
