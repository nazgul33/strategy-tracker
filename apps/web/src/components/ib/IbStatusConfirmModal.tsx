import type { RunStatus } from '../../api';
import { useT } from '../../i18n';
import { Button, Modal } from '../ui';

// The close / pause confirmation. Closing always asks; pausing asks only when today's orders were sent.
export function IbStatusConfirmModal({
  confirming,
  busyStatus,
  ordersSentToday,
  onDismiss,
  onConfirm,
}: {
  confirming: 'close' | 'pause';
  busyStatus: RunStatus | null;
  ordersSentToday: boolean;
  onDismiss: () => void;
  onConfirm: (status: RunStatus) => Promise<void>;
}) {
  const t = useT();
  return (
    <Modal
      title={t(confirming === 'close' ? 'actionClose' : 'actionPause')}
      onClose={() => onDismiss()}
      dismissible={busyStatus === null}
    >
      <div className="mb-4 space-y-2 text-sm">
        {confirming === 'close' && <p>{t('confirmClose')}</p>}
        {confirming === 'close' && <p>{t('ib.closeFreezes')}</p>}
        {ordersSentToday && <p>{t('ib.closeAssumes')}</p>}
      </div>
      <div className="flex justify-end gap-2">
        <Button disabled={busyStatus !== null} onClick={() => onDismiss()}>
          {t('cancel')}
        </Button>
        <Button
          variant={confirming === 'close' ? 'danger' : 'primary'}
          busy={busyStatus === (confirming === 'close' ? 'closed' : 'paused')}
          onClick={() => {
            void onConfirm(confirming === 'close' ? 'closed' : 'paused').then(() => onDismiss());
          }}
        >
          {t('confirm')}
        </Button>
      </div>
    </Modal>
  );
}
