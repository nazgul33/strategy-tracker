// The Broker field of the three create forms: where the run trades, mPOP (screenshots) or a stored broker account.
import { useCallback, useEffect, useRef, useState } from 'react';

import { brokerApi } from '../../api.broker';
import type { BrokerAccountDto } from '../../api.broker.types';
import { useT } from '../../i18n';
import { accountLabel } from '../broker/accountLine';
import { Field, Select } from '../ui';
import { brokerChoiceFrom, brokerChoiceOf, brokerValueOf, type BrokerChoice } from './brokerChoice';

export interface BrokerChoices {
  accounts: BrokerAccountDto[];
  choice: BrokerChoice;
  setChoice(c: BrokerChoice): void;
  /** True until the first read of the accounts ends; nothing can be chosen meanwhile. */
  loading: boolean;
  /** For a create refused with `broker-account-unknown`: drops the choice and reads the accounts again. */
  forget(): void;
}

/**
 * The stored accounts and the form's choice among them. The choice starts unset and is mPOP only once the server has said that no account
 * is stored: a read that fails leaves it unset, so a run never goes to mPOP without the owner having seen his accounts or chosen it.
 */
export function useBrokerChoices(): BrokerChoices {
  const [accounts, setAccounts] = useState<BrokerAccountDto[]>([]);
  const [choice, setChoice] = useState<BrokerChoice>({ kind: 'unset' });
  const [loading, setLoading] = useState(true);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    brokerApi.list().then(
      (list) => {
        if (!live.current) return;
        setAccounts(list.accounts);
        setChoice(brokerChoiceOf(list.accounts));
        setLoading(false);
      },
      () => {
        if (live.current) setLoading(false);
      },
    );
    return () => {
      live.current = false;
    };
  }, []);

  const forget = useCallback(() => {
    setChoice({ kind: 'unset' });
    brokerApi.list().then(
      (list) => {
        if (!live.current) return;
        setAccounts(list.accounts);
        // A choice made while the list was read again holds only when the list still has it.
        setChoice((c) => (c.kind === 'account' && !list.accounts.some((a) => a.id === c.id) ? { kind: 'unset' } : c));
      },
      () => {},
    );
  }, []);

  return { accounts, choice, setChoice, loading, forget };
}

/**
 * A full row of the form's two-column grid. The placeholder is listed while nothing is chosen or an account is stored, and cannot be chosen
 * back; the note says what an account run is and shows only for an account.
 */
export function BrokerField({
  accounts,
  choice,
  onChange,
  loading = false,
}: {
  accounts: readonly BrokerAccountDto[];
  choice: BrokerChoice;
  onChange(c: BrokerChoice): void;
  loading?: boolean;
}) {
  const t = useT();
  return (
    <div data-testid="brokerField" className="col-span-2">
      <Field label={t('broker.field.label')} hint={choice.kind === 'account' ? t('broker.field.manualNote') : undefined}>
        <Select
          data-testid="brokerSelect"
          className="w-full"
          required
          disabled={loading}
          value={brokerValueOf(choice)}
          onChange={(e) => onChange(brokerChoiceFrom(e.target.value, accounts))}
        >
          {(choice.kind === 'unset' || accounts.length > 0) && (
            <option value="" disabled>
              {t('broker.field.choose')}
            </option>
          )}
          <option value="mpop">{t('platform.mpop')}</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {accountLabel(a, t)}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}
