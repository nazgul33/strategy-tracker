import { describe, expect, test } from 'bun:test';
import { parseEnv } from '../src/wire/deps';

const base = {
  DATABASE_URL: 'mysql://root:test@127.0.0.1:3307/st_test',
  APP_PASSWORD: 'hunter2',
  SESSION_SECRET: 's3cret',
};

describe('parseEnv: BROKER_SECRET_KEY', () => {
  test('unset gives null', () => {
    expect(parseEnv(base).brokerSecretKey).toBeNull();
  });

  test('empty gives null', () => {
    expect(parseEnv({ ...base, BROKER_SECRET_KEY: '  ' }).brokerSecretKey).toBeNull();
  });

  test('a 32-byte key is decoded', () => {
    const cfg = parseEnv({ ...base, BROKER_SECRET_KEY: Buffer.alloc(32, 5).toString('base64') });
    expect(cfg.brokerSecretKey?.length).toBe(32);
  });

  test('a bad key is listed', () => {
    expect(() => parseEnv({ ...base, BROKER_SECRET_KEY: 'short' })).toThrow(/invalid environment: .*BROKER_SECRET_KEY/);
  });

  test('the failure message does not echo the value', () => {
    let message = '';
    try {
      parseEnv({ ...base, BROKER_SECRET_KEY: 'not-the-key-value' });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain('BROKER_SECRET_KEY');
    expect(message).not.toContain('not-the-key-value');
  });
});
