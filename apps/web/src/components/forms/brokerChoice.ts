// The Broker choice of a create form: mPOP (screenshots) or a stored broker account. Pure.
import type { BrokerAccountDto } from '../../api.broker.types';

export type BrokerChoice = { kind: 'unset' } | { kind: 'mpop' } | { kind: 'account'; id: number };

const MPOP_VALUE = 'mpop';

/** What a form starts with once the accounts are read: mPOP when none is stored, else nothing, so the owner chooses. */
export function brokerChoiceOf(accounts: readonly BrokerAccountDto[]): BrokerChoice {
  return accounts.length === 0 ? { kind: 'mpop' } : { kind: 'unset' };
}

/** The create body's `brokerAccountId`: an account's id, undefined for mPOP (the key is left out), 'missing' while nothing is chosen. */
export function brokerAccountIdOf(choice: BrokerChoice): number | undefined | 'missing' {
  if (choice.kind === 'unset') return 'missing';
  return choice.kind === 'account' ? choice.id : undefined;
}

/** True when the chosen account's last check passed and found delayed prices, and the run has a cut-loss. */
export function delayedWarningFor(choice: BrokerChoice, accounts: readonly BrokerAccountDto[], cutLossPpm: number): boolean {
  if (choice.kind !== 'account' || cutLossPpm <= 0) return false;
  const check = accounts.find((a) => a.id === choice.id)?.lastCheck;
  return check !== null && check !== undefined && check.ok && check.prices === 'delayed';
}

/** The option value of a choice: '' for the placeholder, `mpop`, or the account's id. */
export function brokerValueOf(choice: BrokerChoice): string {
  if (choice.kind === 'unset') return '';
  return choice.kind === 'mpop' ? MPOP_VALUE : String(choice.id);
}

/** The choice of an option value; a value that names no listed account is no choice. */
export function brokerChoiceFrom(value: string, accounts: readonly BrokerAccountDto[]): BrokerChoice {
  if (value === MPOP_VALUE) return { kind: 'mpop' };
  const account = accounts.find((a) => String(a.id) === value);
  return account === undefined ? { kind: 'unset' } : { kind: 'account', id: account.id };
}
