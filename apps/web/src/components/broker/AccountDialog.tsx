import { useState, type FormEvent } from 'react';
import { brokerApi } from '../../api.broker';
import type { BrokerAccountDto, BrokerAccountInput, BrokerPlatformDto } from '../../api.broker.types';
import { errorText } from '../../errortext';
import { useT } from '../../i18n';
import { Button, ErrorNote, Field, Input, Modal, Select } from '../ui';

interface Props {
  platforms: BrokerPlatformDto[];
  /** the account to edit; absent when one is added */
  account?: BrokerAccountDto;
  onClose: () => void;
  /** the account was written: the list is read again */
  onSaved: () => void;
}

/**
 * Adds an account, or edits one. A secret typed here is sent once and never shown again: on edit the secret fields start empty and
 * an empty one keeps what is stored. An edit sends the nickname and only the fields the owner changed.
 */
export function AccountDialog({ platforms, account, onClose, onSaved }: Props) {
  const t = useT();
  const [nickname, setNickname] = useState(account?.nickname ?? '');
  const [platformId, setPlatformId] = useState(account?.platform ?? platforms[0]?.id ?? '');
  const [accountNumber, setAccountNumber] = useState('');
  const fields = platforms.find((p) => p.id === platformId)?.credentials ?? [];
  const shown = (key: string, secret: boolean) => (account === undefined || secret ? '' : (account.fields[key] ?? ''));
  const [values, setValues] = useState<Record<string, string>>({});
  const value = (key: string, secret: boolean) => values[key] ?? shown(key, secret);
  // After a key change the stored secrets cannot be opened: nothing is kept, so no placeholder promises it.
  const unreadable = account?.lastCheck?.ok === false && account.lastCheck.reason === 'secrets-unreadable';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const build = (): BrokerAccountInput => {
    if (account === undefined) {
      return { nickname, platform: platformId, accountNumber, credentials: Object.fromEntries(fields.map((f) => [f.key, value(f.key, f.secret)])) };
    }
    const credentials: Record<string, string> = {};
    for (const f of fields) {
      const v = value(f.key, f.secret);
      if (v !== '' && v !== shown(f.key, f.secret)) credentials[f.key] = v;
    }
    return { nickname, ...(accountNumber !== '' ? { accountNumber } : {}), credentials };
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const input = build();
      if (account === undefined) await brokerApi.add(input);
      else await brokerApi.edit(account.id, input);
    } catch (err) {
      setError(errorText(err, t, 'settings.accounts.err'));
      setBusy(false);
      return;
    }
    onClose();
    onSaved();
  };

  const title = account === undefined ? t('settings.accounts.dialog.addTitle') : t('settings.accounts.dialog.editTitle', { nickname: account.nickname });
  return (
    <Modal title={title} onClose={onClose} dismissible={!busy}>
      <form onSubmit={(e) => void save(e)} noValidate className="space-y-3">
        {error !== null && <ErrorNote message={error} />}
        <Field label={t('settings.accounts.dialog.nickname')}>
          <Input data-testid="account-nickname" value={nickname} onChange={(e) => setNickname(e.target.value)} autoComplete="off" />
        </Field>
        {account === undefined && (
          <Field label={t('settings.accounts.dialog.platform')}>
            <Select data-testid="account-platform" value={platformId} onChange={(e) => { setPlatformId(e.target.value); setValues({}); }}>
              {platforms.map((p) => <option key={p.id} value={p.id}>{t(`platform.${p.id}`)}</option>)}
            </Select>
          </Field>
        )}
        <Field label={t('settings.accounts.dialog.accountNumber')}>
          <Input
            data-testid="account-number"
            value={accountNumber}
            onChange={(e) => setAccountNumber(e.target.value)}
            placeholder={account === undefined || unreadable ? '' : t('settings.accounts.dialog.accountNumberKeep', { last4: account.accountLast4 })}
            autoComplete="off"
          />
        </Field>
        {fields.map((f) => (
          <Field key={f.key} label={t(f.labelKey)}>
            <Input
              data-testid={`account-field-${f.key}`}
              type={f.secret ? 'password' : 'text'}
              value={value(f.key, f.secret)}
              onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
              maxLength={f.maxLength}
              placeholder={f.secret && account !== undefined && !unreadable ? t('settings.accounts.dialog.secretKeep') : ''}
              autoComplete={f.secret ? 'new-password' : 'off'}
              {...(f.secret ? { 'data-1p-ignore': true, 'data-lpignore': 'true' } : {})}
            />
          </Field>
        ))}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={busy}>{t('cancel')}</Button>
          <Button type="submit" variant="primary" data-testid="account-save" busy={busy}>{t('settings.accounts.dialog.save')}</Button>
        </div>
      </form>
    </Modal>
  );
}
