import { useState } from 'react';
import { brokerApi } from '../../api.broker';
import type { BrokerAccountDto, BrokerCheckDto } from '../../api.broker.types';
import { errorText } from '../../errortext';
import { nyDateTime } from '../../format';
import { useT } from '../../i18n';
import { useAsync } from '../hooks';
import { Button, EmptyNote, ErrorNote, SectionTitle, Spinner } from '../ui';
import { AccountDialog } from './AccountDialog';
import { accountLabel, checkLines } from './accountLine';
import { RemoveAccountDialog } from './RemoveAccountDialog';

type Open = { kind: 'add' } | { kind: 'edit'; account: BrokerAccountDto } | { kind: 'remove'; account: BrokerAccountDto };

/** The Settings page's broker accounts: each with its last check and the buttons Test connection, Edit and Remove. */
export function AccountsSection() {
  const t = useT();
  const list = useAsync(() => brokerApi.list(), []);
  const [open, setOpen] = useState<Open | null>(null);
  const [testing, setTesting] = useState<number | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  // The checks run here, until the list is read again: the list answers the stored check, which is the same one.
  const [fresh, setFresh] = useState<Record<number, { check: BrokerCheckDto; checkedAt: string }>>({});

  const changed = () => {
    setFresh({});
    void list.reload();
  };

  const test = async (id: number) => {
    setTesting(id);
    setTestError(null);
    try {
      const result = await brokerApi.test(id);
      setFresh((f) => ({ ...f, [id]: result }));
    } catch (err) {
      setTestError(errorText(err, t, 'settings.accounts.err'));
    } finally {
      setTesting(null);
    }
  };

  if (list.error !== undefined) return <ErrorNote message={list.error} />;
  if (list.data === undefined) return <Spinner />;
  const { storable, platforms, accounts } = list.data;

  return (
    <section data-testid="accounts-section" className="max-w-lg space-y-3">
      <SectionTitle>{t('settings.accounts.title')}</SectionTitle>
      <p className="text-xs text-muted-foreground">{t('settings.accounts.intro')}</p>
      {!storable && <p data-testid="accounts-no-key" className="text-sm text-destructive">{t('settings.accounts.noKey')}</p>}
      {testError !== null && <ErrorNote message={testError} onDismiss={() => setTestError(null)} />}
      {accounts.length === 0 && <EmptyNote>{t('settings.accounts.empty')}</EmptyNote>}
      {accounts.map((a) => {
        const shown = fresh[a.id] ?? (a.lastCheck !== null ? { check: a.lastCheck, checkedAt: a.lastCheckAt ?? '' } : null);
        return (
          <div key={a.id} className="rounded-lg border border-border p-3">
            <div data-testid={`account-${a.id}`} className="text-sm font-medium">{accountLabel(a, t)}</div>
            <div data-testid={`account-check-${a.id}`} className="mt-1 space-y-0.5 text-xs text-muted-foreground">
              {shown !== null && checkLines(shown.check, t).map((line, i) => <div key={i}>{line}</div>)}
              <div>{shown !== null && shown.checkedAt !== '' ? t('settings.accounts.checkedAt', { at: nyDateTime(shown.checkedAt) }) : t('settings.accounts.neverChecked')}</div>
            </div>
            <div className="mt-2 flex gap-2">
              <Button data-testid={`account-test-${a.id}`} disabled={!storable || testing !== null} busy={testing === a.id} onClick={() => void test(a.id)}>{t('settings.accounts.test')}</Button>
              <Button data-testid={`account-edit-${a.id}`} disabled={!storable} onClick={() => setOpen({ kind: 'edit', account: a })}>{t('settings.accounts.edit')}</Button>
              <Button data-testid={`account-remove-${a.id}`} variant="danger" onClick={() => setOpen({ kind: 'remove', account: a })}>{t('settings.accounts.remove')}</Button>
            </div>
          </div>
        );
      })}
      {storable && <Button data-testid="accounts-add" onClick={() => setOpen({ kind: 'add' })}>{t('settings.accounts.add')}</Button>}
      {open?.kind === 'add' && <AccountDialog platforms={platforms} onClose={() => setOpen(null)} onSaved={changed} />}
      {open?.kind === 'edit' && <AccountDialog platforms={platforms} account={open.account} onClose={() => setOpen(null)} onSaved={changed} />}
      {open?.kind === 'remove' && <RemoveAccountDialog account={open.account} onClose={() => setOpen(null)} onRemoved={changed} />}
    </section>
  );
}
