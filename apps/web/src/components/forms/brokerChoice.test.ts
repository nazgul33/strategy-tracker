import { describe, expect, test } from 'bun:test';

import type { BrokerCheckDto } from '../../api.broker.types';
import { brokerAccount } from '../../testing/brokerAccounts';
import { brokerAccountIdOf, brokerChoiceFrom, brokerChoiceOf, brokerValueOf, delayedWarningFor, type BrokerChoice } from './brokerChoice';

const DELAYED: BrokerCheckDto = { ok: true, accountNumber: 'unchecked', usdOrderable: '0', holdings: 0, prices: 'delayed' };
const ACCOUNT: BrokerChoice = { kind: 'account', id: 3 };

describe('brokerChoice', () => {
  test('no account means mPOP chosen; accounts mean unset', () => {
    expect(brokerChoiceOf([])).toEqual({ kind: 'mpop' });
    expect(brokerChoiceOf([brokerAccount()])).toEqual({ kind: 'unset' });
  });

  test('brokerAccountIdOf: unset is missing, mPOP is undefined, an account is its id', () => {
    expect(brokerAccountIdOf({ kind: 'unset' })).toBe('missing');
    expect(brokerAccountIdOf({ kind: 'mpop' })).toBeUndefined();
    expect(brokerAccountIdOf(ACCOUNT)).toBe(3);
  });

  test('the delayed warning needs a passed check with delayed prices and a cut-loss above 0', () => {
    const delayed = [brokerAccount({ lastCheck: DELAYED })];
    expect(delayedWarningFor(ACCOUNT, delayed, 30_000)).toBe(true);
    expect(delayedWarningFor(ACCOUNT, [brokerAccount({ lastCheck: { ...DELAYED, prices: 'realtime' } })], 30_000)).toBe(false);
    expect(delayedWarningFor(ACCOUNT, [brokerAccount({ lastCheck: { ...DELAYED, prices: 'unknown' } })], 30_000)).toBe(false);
    expect(delayedWarningFor(ACCOUNT, [brokerAccount({ lastCheck: { ok: false, reason: 'login', code: 'x', detail: '' } })], 30_000)).toBe(false);
    expect(delayedWarningFor(ACCOUNT, [brokerAccount({ lastCheck: null })], 30_000)).toBe(false);
    expect(delayedWarningFor(ACCOUNT, delayed, 0)).toBe(false);
    expect(delayedWarningFor({ kind: 'mpop' }, delayed, 30_000)).toBe(false);
    expect(delayedWarningFor({ kind: 'unset' }, delayed, 30_000)).toBe(false);
  });

  test('the delayed warning reads the chosen account, not another one', () => {
    const accounts = [brokerAccount({ id: 3, lastCheck: null }), brokerAccount({ id: 4, lastCheck: DELAYED })];
    expect(delayedWarningFor(ACCOUNT, accounts, 30_000)).toBe(false);
    expect(delayedWarningFor({ kind: 'account', id: 4 }, accounts, 30_000)).toBe(true);
    expect(delayedWarningFor({ kind: 'account', id: 9 }, accounts, 30_000)).toBe(false);
  });

  test('a choice and its option value turn into each other', () => {
    const accounts = [brokerAccount()];
    expect(brokerValueOf({ kind: 'unset' })).toBe('');
    expect(brokerValueOf({ kind: 'mpop' })).toBe('mpop');
    expect(brokerValueOf(ACCOUNT)).toBe('3');
    expect(brokerChoiceFrom('', accounts)).toEqual({ kind: 'unset' });
    expect(brokerChoiceFrom('mpop', accounts)).toEqual({ kind: 'mpop' });
    expect(brokerChoiceFrom('3', accounts)).toEqual(ACCOUNT);
  });

  test('a value that names no listed account is no choice', () => {
    expect(brokerChoiceFrom('9', [brokerAccount()])).toEqual({ kind: 'unset' });
    expect(brokerChoiceFrom('x', [brokerAccount()])).toEqual({ kind: 'unset' });
  });
});
