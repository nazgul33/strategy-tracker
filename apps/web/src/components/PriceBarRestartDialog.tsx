import { useState } from 'react';
import { ApiError } from '../api';
import { priceBarsApi } from '../api.pricebars';
import { errorText } from '../errortext';
import { useT } from '../i18n';
import { Button, ErrorNote, Modal } from './ui';

/**
 * Asks before a held ticker's candles are deleted. Both buttons are off while the request runs; a failure stays in the dialog.
 * When nothing was deleted because the ticker is no longer stopped (409 `not-held`: the app released it meanwhile) or the stop
 * has an explanation by now (409 `explained`: there is nothing to decide), the dialog says so and offers only to close; the
 * tables are read again at once (`onDone`).
 */
export function PriceBarRestartDialog({ ticker, onClose, onDone }: { ticker: string; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<'not-held' | 'explained' | null>(null);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await priceBarsApi.restart(ticker);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && (err.code === 'not-held' || err.code === 'explained')) {
        setRefused(err.code);
        setBusy(false);
        onDone();
        return;
      }
      setError(errorText(err, t));
      setBusy(false);
      return;
    }
    onClose();
    onDone();
  };

  if (refused !== null) {
    return (
      <Modal title={t('settings.bars.restartTitle', { ticker })} onClose={onClose}>
        <div className="space-y-3">
          {refused === 'not-held' ? (
            <p data-bars-restart-gone className="text-sm text-muted-foreground">{t('settings.bars.restartGone', { ticker })}</p>
          ) : (
            <p data-bars-restart-explained className="text-sm text-muted-foreground">{t('settings.bars.restartExplained')}</p>
          )}
          <div className="flex justify-end">
            <Button data-bars-restart-close onClick={onClose}>{t('close')}</Button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={t('settings.bars.restartTitle', { ticker })} onClose={onClose} dismissible={!busy}>
      <div className="space-y-3">
        {error !== null && <ErrorNote message={error} />}
        <p className="text-sm text-muted-foreground">{t('settings.bars.restartBody', { ticker })}</p>
        <div className="flex justify-end gap-2">
          <Button data-bars-restart-cancel onClick={onClose} disabled={busy}>{t('cancel')}</Button>
          <Button data-bars-restart-confirm variant="danger" busy={busy} onClick={() => void confirm()}>{t('settings.bars.restartConfirm')}</Button>
        </div>
      </div>
    </Modal>
  );
}
