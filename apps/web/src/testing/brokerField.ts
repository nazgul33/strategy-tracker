// The Broker field of the create forms, as the tests drive it. The queries need a registered DOM at call time, not at import time.
import { act } from 'react';

import type { BrokerCheckDto } from '../api.broker.types';
import { brokerAccount } from './brokerAccounts';
import { elementByTestId } from './dom';

/** The account of the plan's values: `Main US · Meritz · ****7801`, id 3. */
export const MAIN_US = brokerAccount({ accountLast4: '7801' });
export const MAIN_US_LABEL = 'Main US · Meritz · ****7801';

/** A check that passed and found delayed prices. */
export const DELAYED_CHECK: Extract<BrokerCheckDto, { ok: true }> = { ok: true, accountNumber: 'unchecked', usdOrderable: '1000000', holdings: 0, prices: 'delayed' };

export function brokerSelect(): HTMLSelectElement {
  return elementByTestId('brokerSelect') as HTMLSelectElement;
}

/** The options as the owner reads them, in order. */
export function brokerOptions(): string[] {
  return [...brokerSelect().options].map((o) => o.textContent ?? '');
}

/** Chooses an option by its value: `mpop`, or an account's id. */
export async function chooseBroker(value: string | number): Promise<void> {
  await act(async () => {
    const select = brokerSelect();
    select.value = String(value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

/** The note under the field, or null when none is shown. */
export function brokerNote(): string | null {
  return elementByTestId('brokerField').querySelector('[data-field-hint]')?.textContent ?? null;
}
