import { describe, expect, test } from 'bun:test';
import { buildPendingKeyboard, createBot } from '@st/telegram';

import { makeChatAction, makeSend, SEND_TIMEOUT_MS } from '../src/wire/send';
import type { ChatActionApi, MessageApi } from '../src/wire/send';

function fakeApi() {
  const calls: [string, string, Record<string, unknown> | undefined][] = [];
  const api: MessageApi = {
    async sendMessage(chatId, text, other) {
      calls.push([chatId, text, other]);
    },
  };
  return { api, calls };
}

describe('makeSend', () => {
  test('forwards the reply markup to sendMessage', async () => {
    const { api, calls } = fakeApi();
    await makeSend(() => api)('111', 'Booked ...', { reply_markup: buildPendingKeyboard('5') });
    expect(calls).toEqual([['111', 'Booked ...', { reply_markup: buildPendingKeyboard('5') }]]);
  });

  test('a plain message reaches sendMessage with no options', async () => {
    const { api, calls } = fakeApi();
    await makeSend(() => api)('111', 'hi');
    expect(calls).toEqual([['111', 'hi', undefined]]);
  });

  test('without a bot it logs and sends nothing', async () => {
    const lines: string[] = [];
    await makeSend(() => null, (l) => lines.push(l))('42', 'x'.repeat(200));
    expect(lines).toEqual(['[send:42] ' + 'x'.repeat(120)]);
  });

  test('resolves the API on every call', async () => {
    const { api, calls } = fakeApi();
    let current: MessageApi | null = null;
    const lines: string[] = [];
    const send = makeSend(() => current, (l) => lines.push(l));
    await send('1', 'first');
    current = api;
    await send('1', 'second');
    expect(lines).toEqual(['[send:1] first']);
    expect(calls).toEqual([['1', 'second', undefined]]);
  });

  test('a sendMessage that never answers rejects after the limit', async () => {
    let given: AbortSignal | undefined;
    const api: MessageApi = {
      sendMessage(_chatId, _text, _other, signal) {
        given = signal as AbortSignal;
        return new Promise((_resolve, reject) => {
          given!.addEventListener('abort', () => reject(new Error('aborted by the limit')));
        });
      },
    };
    const started = Date.now();
    await expect(makeSend(() => api, () => {}, 20)('1', 'x')).rejects.toThrow('aborted by the limit');
    expect(Date.now() - started).toBeLessThan(1000);
    expect(given!.aborted).toBe(true);
    expect((given!.reason as Error).name).toBe('TimeoutError');
  });

  test('the keyboard is still forwarded, with a signal as the fourth argument', async () => {
    const calls: unknown[][] = [];
    const api: MessageApi = {
      async sendMessage(...args) {
        calls.push(args);
      },
    };
    await makeSend(() => api)('111', 'Booked ...', { reply_markup: buildPendingKeyboard('5') });
    expect(calls[0]![2]).toEqual({ reply_markup: buildPendingKeyboard('5') });
    expect(typeof (calls[0]![3] as { addEventListener: unknown }).addEventListener).toBe('function');
  });

  test('the default limit is 15 seconds', () => {
    expect(SEND_TIMEOUT_MS).toBe(15_000);
  });

  test("grammy's bot API satisfies MessageApi and ChatActionApi", () => {
    const api: MessageApi & ChatActionApi = createBot({ token: '1:x', allowedChatIds: [], onPhoto() {}, onConfirm() {}, onChoice() {}, onIbAction() {}, onStatus() {}, onOrders() {}, blocked: () => false }).api;
    expect(typeof api.sendMessage).toBe('function');
    expect(typeof api.sendChatAction).toBe('function');
  });
});

describe('makeChatAction', () => {
  test('sends the action with a 15 second signal', async () => {
    const calls: unknown[][] = [];
    const api: ChatActionApi = { async sendChatAction(...args) { calls.push(args); } };
    await makeChatAction(() => api)('111', 'typing');
    expect(calls[0]!.slice(0, 3)).toEqual(['111', 'typing', undefined]);
    const signal = calls[0]![3] as AbortSignal;
    expect(typeof signal.addEventListener).toBe('function');
    expect(signal.aborted).toBe(false);
  });

  test('without a bot it does nothing', async () => {
    await makeChatAction(() => null)('111', 'typing');
  });

  test('a call that never answers is aborted after the limit', async () => {
    let given: AbortSignal | undefined;
    const api: ChatActionApi = {
      sendChatAction(_chatId, _action, _other, signal) {
        given = signal as AbortSignal;
        return new Promise((_resolve, reject) => given!.addEventListener('abort', () => reject(new Error('aborted by the limit'))));
      },
    };
    await expect(makeChatAction(() => api, 20)('1', 'typing')).rejects.toThrow('aborted by the limit');
    expect(given!.aborted).toBe(true);
  });
});
