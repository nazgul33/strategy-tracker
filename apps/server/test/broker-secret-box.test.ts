import { describe, expect, test } from 'bun:test';
import { makeSecretBox, parseBrokerKey } from '../src/wire/broker/secret-box';

const KEY = new Uint8Array(32).fill(7);
const OTHER_KEY = new Uint8Array(32).fill(9);

async function unreadable(run: () => Promise<string>): Promise<void> {
  let caught: unknown = null;
  try {
    await run();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(Error);
  expect((caught as Error).message).toBe('sealed value unreadable');
}

describe('secret box', () => {
  test('seal then open gives the text back, and two seals differ', async () => {
    const box = makeSecretBox(KEY);
    const a = await box.seal('{"appKey":"k"}', 'broker-secrets');
    const b = await box.seal('{"appKey":"k"}', 'broker-secrets');
    expect(a).not.toBe(b);
    expect(a.startsWith('v1:')).toBe(true);
    expect(b.startsWith('v1:')).toBe(true);
    expect(await box.open(a, 'broker-secrets')).toBe('{"appKey":"k"}');
    expect(await box.open(b, 'broker-secrets')).toBe('{"appKey":"k"}');
  });

  test('an empty text and a non-ASCII text round-trip', async () => {
    const box = makeSecretBox(KEY);
    expect(await box.open(await box.seal('', 'broker-token'), 'broker-token')).toBe('');
    expect(await box.open(await box.seal('값 ✓', 'broker-token'), 'broker-token')).toBe('값 ✓');
  });

  test('the wrong purpose, a wrong key, a changed byte and a missing prefix all throw sealed value unreadable', async () => {
    const box = makeSecretBox(KEY);
    const sealed = await box.seal('plain text', 'broker-secrets');
    await unreadable(() => box.open(sealed, 'broker-token'));
    await unreadable(() => makeSecretBox(OTHER_KEY).open(sealed, 'broker-secrets'));
    await unreadable(() => box.open(sealed.slice(3), 'broker-secrets'));
    await unreadable(() => box.open('', 'broker-secrets'));
    await unreadable(() => box.open('v1:', 'broker-secrets'));
    await unreadable(() => box.open('v1:@@@not base64@@@', 'broker-secrets'));

    const bytes = Buffer.from(sealed.slice(3), 'base64');
    for (const at of [0, 12, bytes.length - 1]) {
      const changed = Buffer.from(bytes);
      changed[at] = (changed[at] ?? 0) ^ 1;
      await unreadable(() => box.open(`v1:${changed.toString('base64')}`, 'broker-secrets'));
    }
  });

  test('an error never carries the plain text or the sealed value', async () => {
    const box = makeSecretBox(KEY);
    const sealed = await box.seal('very-secret-plain', 'broker-secrets');
    try {
      await box.open(sealed, 'broker-token');
      throw new Error('expected a throw');
    } catch (e) {
      const text = String((e as Error).message) + String((e as Error).stack ?? '');
      expect(text).not.toContain('very-secret-plain');
      expect(text).not.toContain(sealed);
    }
  });
});

describe('parseBrokerKey', () => {
  test('parseBrokerKey accepts exactly 32 bytes in base64', () => {
    const ok = parseBrokerKey(Buffer.alloc(32, 7).toString('base64'));
    expect(ok?.length).toBe(32);
    expect(Array.from(ok ?? [])).toEqual(Array.from(KEY));
    expect(parseBrokerKey(Buffer.alloc(31, 7).toString('base64'))).toBeNull();
    expect(parseBrokerKey(Buffer.alloc(33, 7).toString('base64'))).toBeNull();
    const urlSafe = Buffer.alloc(32, 0xfb).toString('base64');
    expect(urlSafe).toContain('+');
    expect(parseBrokerKey(urlSafe.replace(/\+/g, '-').replace(/\//g, '_'))).toBeNull();
    expect(parseBrokerKey(Buffer.alloc(32, 7).toString('base64').replace(/=+$/, ''))).toBeNull();
    expect(parseBrokerKey('')).toBeNull();
    expect(parseBrokerKey('short')).toBeNull();
  });
});
