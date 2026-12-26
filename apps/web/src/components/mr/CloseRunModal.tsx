import { useT } from '../../i18n';
import { Button, Modal } from '../ui';

export function MrCloseRunModal({ busy, onCancel, onConfirm }: { busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  const t = useT();
  return (
    <Modal title={t('actionClose')} onClose={onCancel}>
      <p className="mb-4 text-sm">{t('confirmCloseMr')}</p>
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>{t('cancel')}</Button>
        <Button variant="danger" busy={busy} onClick={onConfirm}>
          {t('confirm')}
        </Button>
      </div>
    </Modal>
  );
}
