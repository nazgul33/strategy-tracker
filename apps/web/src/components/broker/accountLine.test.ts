import { describe, expect, test } from 'bun:test';

import { lookup } from '../../i18n/catalog';
import type { BrokerCheckDto } from '../../api.broker.types';
import { brokerAccount } from '../../testing/brokerAccounts';
import { accountLabel, checkLines } from './accountLine';

const en = (key: string, params?: Record<string, string | number>) => lookup('en', key, params);
const ko = (key: string, params?: Record<string, string | number>) => lookup('ko', key, params);

describe('accountLine', () => {
  test('accountLabel is the nickname, the platform and the masked number', () => {
    expect(accountLabel(brokerAccount(), en)).toBe('Main US · Meritz · ****5678');
    expect(accountLabel(brokerAccount({ platform: 'mpop' }), ko)).toContain('mPOP (스크린샷)');
  });

  test('an ok check is one line', () => {
    const check: BrokerCheckDto = { ok: true, accountNumber: 'unchecked', usdOrderable: '123456700', holdings: 2, prices: 'delayed' };
    expect(checkLines(check, en)).toEqual(['Account number not checked until the first order notice · USD available $12,345.67 · 2 holdings · Live prices delayed']);
    expect(checkLines({ ...check, accountNumber: 'mismatch', prices: 'realtime' }, en)[0]).toBe('Account number does not match · USD available $12,345.67 · 2 holdings · Live prices real-time');
  });

  test('a failure is its reason, then the code and detail', () => {
    expect(checkLines({ ok: false, reason: 'login', code: 'EGW00103', detail: 'bad key' }, en)).toEqual(['Login refused', 'EGW00103: bad key']);
  });

  test('secrets-unreadable is one line', () => {
    expect(checkLines({ ok: false, reason: 'secrets-unreadable', code: 'secrets-unreadable', detail: '' }, en)).toEqual([
      'The stored credentials cannot be read with this BROKER_SECRET_KEY: edit the account and enter the account number and every secret field again',
    ]);
    expect(checkLines({ ok: false, reason: 'secrets-unreadable', code: 'secrets-unreadable', detail: '' }, ko)).toEqual([
      '저장된 인증 정보를 이 BROKER_SECRET_KEY로 읽을 수 없습니다. 계좌를 수정해 계좌번호와 모든 비밀 항목을 다시 입력하세요',
    ]);
  });
});
