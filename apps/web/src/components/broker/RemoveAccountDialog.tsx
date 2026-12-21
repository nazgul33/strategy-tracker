import { useState } from 'react';
import { ApiError } from '../../api';
import { brokerApi } from '../../api.broker';
import type { BrokerAccountDto } from '../../api.broker.types';
import { errorText } from '../../errortext';
import { useT } from '../../i18n';
import { Button, ErrorNote, Modal } from '../ui';

/** The names of the runs a 409 `account-in-use` lists (`body.runs`), joined with `, `. */
function runNames(err: unknown): string {
  if (!(err instanceof ApiError) || !Array.isArray(err.body.runs)) return '';
  return (err.body.runs as { name?: unknown }[]).map((r) => String(r.name ?? '')).filter((n) => n !== '').join(', ');
}

/** Asks before an account and its stored credentials are deleted. A refusal (a run still uses the account) stays in the dialog. */
export function RemoveAccountDialog({ account, onClose, onRemoved }: { account: BrokerAccountDto; onClose: () => void; onRemoved: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await brokerApi.remove(account.id);
    } catch (err) {
      const names = runNames(err);
      const text = errorText(err, t, 'settings.accounts.err');
      setError(names === '' ? text : `${text} ${names}`);
      setBusy(false);
      return;
    }
    onClose();
    onRemoved();
  };

  return (
    <Modal alert title={t('settings.accounts.removeTitle', { nickname: account.nickname })} onClose={onClose} dismissible={!busy}>
      <div className="space-y-3">
        {error !== null && <ErrorNote message={error} />}
        <p className="text-sm text-muted-foreground">{t('settings.accounts.removeBody')}</p>
        <div className="flex justify-end gap-2">
          <Button data-testid="account-remove-cancel" onClick={onClose} disabled={busy}>{t('cancel')}</Button>
          <Button data-testid="account-remove-confirm" variant="danger" busy={busy} onClick={() => void confirm()}>{t('settings.accounts.removeConfirm')}</Button>
        </div>
      </div>
    </Modal>
  );
}
