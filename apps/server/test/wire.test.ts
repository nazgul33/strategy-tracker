import { describe, expect, test } from 'bun:test';
import { parseEnv } from '../src/wire/deps';

// ---------- parseEnv ----------

const FULL_ENV = {
  DATABASE_URL: 'mysql://root:test@127.0.0.1:3307/st_test',
  APP_PASSWORD: 'hunter2',
  SESSION_SECRET: 's3cret',
  TELEGRAM_BOT_TOKEN: '123456:ABC-DEF',
  TELEGRAM_ALLOWED_CHAT_IDS: '111,222',
  VISION_BASE_URL: 'https://vision.example/v1',
  VISION_MODEL: 'vision-model',
  VISION_API_KEY: 'vkey',
};

describe('parseEnv', () => {
  test('parses a full env and applies defaults', () => {
    const cfg = parseEnv(FULL_ENV);
    expect(cfg.port).toBe(8080);
    expect(cfg.databaseUrl).toBe('mysql://root:test@127.0.0.1:3307/st_test');
    expect(cfg.appPassword).toBe('hunter2');
    expect(cfg.sessionSecret).toBe('s3cret');
    expect(cfg.digestLang).toBe('en');
    expect(cfg.telegram).toEqual({ token: '123456:ABC-DEF', allowedChatIds: ['111', '222'] });
    expect(cfg.visionBaseUrl).toBe('https://vision.example/v1');
    expect(cfg.visionModel).toBe('vision-model');
    expect(cfg.visionApiKey).toBe('vkey');
  });

  test('empty-string vars count as unset; telegram null disables the bot', () => {
    const cfg = parseEnv({
      DATABASE_URL: 'mysql://x', APP_PASSWORD: 'p', SESSION_SECRET: 's', PORT: '9000',
      TELEGRAM_BOT_TOKEN: '', TELEGRAM_ALLOWED_CHAT_IDS: '', VISION_BASE_URL: '', VISION_MODEL: '',
    });
    expect(cfg.port).toBe(9000);
    expect(cfg.telegram).toBeNull();
  });

  test('the vision variables are read without a bot token, and are optional with or without one', () => {
    const base = { DATABASE_URL: 'mysql://x', APP_PASSWORD: 'p', SESSION_SECRET: 's' };
    const read = parseEnv({ ...base, VISION_BASE_URL: 'https://vision.example/v1', VISION_MODEL: 'vision-model' });
    expect(read.telegram).toBeNull();
    expect(read.visionBaseUrl).toBe('https://vision.example/v1');
    expect(read.visionModel).toBe('vision-model');

    for (const env of [base, { ...base, VISION_BASE_URL: '  ', VISION_MODEL: '  ' }]) {
      const cfg = parseEnv(env);
      expect(cfg.visionBaseUrl).toBe('');
      expect(cfg.visionModel).toBe('');
    }

    // a token without them is accepted: they may come from the Settings page
    const cfg = parseEnv({ ...base, TELEGRAM_BOT_TOKEN: '123456:ABC-DEF', TELEGRAM_ALLOWED_CHAT_IDS: '111' });
    expect(cfg.telegram).toEqual({ token: '123456:ABC-DEF', allowedChatIds: ['111'] });
    expect(cfg.visionBaseUrl).toBe('');
    expect(cfg.visionModel).toBe('');
    expect(cfg.visionApiKey).toBe('');
  });

  test('one error lists every missing variable name', () => {
    let message = '';
    try {
      parseEnv({});
      throw new Error('should have thrown');
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain('invalid environment');
    for (const name of ['DATABASE_URL', 'APP_PASSWORD', 'SESSION_SECRET']) expect(message).toContain(name);
    for (const name of ['TELEGRAM_BOT_TOKEN', 'VISION_BASE_URL', 'VISION_MODEL']) expect(message).not.toContain(name);

    let msg2 = '';
    try {
      parseEnv({ TELEGRAM_BOT_TOKEN: 'tok', PORT: 'not-a-number', DIGEST_LANG: 'de', DEFAULT_COST_PERCENT: 'abc' });
      throw new Error('should have thrown');
    } catch (err) {
      msg2 = (err as Error).message;
    }
    for (const name of ['DATABASE_URL', 'APP_PASSWORD', 'SESSION_SECRET', 'TELEGRAM_ALLOWED_CHAT_IDS', 'PORT', 'DIGEST_LANG', 'DEFAULT_COST_PERCENT'])
      expect(msg2).toContain(name);
    for (const name of ['VISION_BASE_URL', 'VISION_MODEL']) expect(msg2).not.toContain(name);
  });

  describe('DEFAULT_COST_PERCENT', () => {
    test('accepted values convert exactly to ppm; unset and blank are the 700 ppm default, 0 is zero', () => {
      const cases: [string | undefined, number][] = [
        [undefined, 700], ['  ', 700], ['0', 0], ['0.000', 0],
        ['0.07', 700], ['0.125', 1250], ['0.001', 10], ['12.5', 125_000], ['100', 1_000_000], ['100.000', 1_000_000],
      ];
      expect(cases.map(([v]) => [v, parseEnv({ ...FULL_ENV, DEFAULT_COST_PERCENT: v }).defaultCostPpm])).toEqual(cases);
    });
    test.each(['abc', '0.0001', '-1', '101', '100.001', '1,5'])('rejects %p by name', (v) => {
      expect(() => parseEnv({ ...FULL_ENV, DEFAULT_COST_PERCENT: v })).toThrow(/DEFAULT_COST_PERCENT/);
    });
  });
});
