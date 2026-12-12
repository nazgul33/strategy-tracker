import { afterEach, describe, expect, it } from 'bun:test';
import { newIdempotencyKey } from './idempotencyKey';

const SHAPE = /^[A-Za-z0-9-]{1,64}$/;
const original = globalThis.crypto.randomUUID;

afterEach(() => {
  globalThis.crypto.randomUUID = original;
});

describe('newIdempotencyKey', () => {
  it('uses crypto.randomUUID when the browser has it', () => {
    globalThis.crypto.randomUUID = () => '11111111-2222-3333-4444-555555555555';
    expect(newIdempotencyKey()).toBe('11111111-2222-3333-4444-555555555555');
  });

  it('falls back to 32 hex characters from getRandomValues where randomUUID is missing (plain HTTP)', () => {
    (globalThis.crypto as { randomUUID?: unknown }).randomUUID = undefined;
    const a = newIdempotencyKey();
    const b = newIdempotencyKey();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(a).toMatch(SHAPE);
    expect(b).not.toBe(a);
  });

  it('the real key has the shape the server takes', () => {
    expect(newIdempotencyKey()).toMatch(SHAPE);
  });
});
