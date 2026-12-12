import type { CaptureDeps } from './capture';

export const SEND_TIMEOUT_MS = 15_000;

export interface MessageApi {
  /** `signal`: grammY types it as the abort-controller shim's AbortSignal; at run time any object with addEventListener is taken. */
  sendMessage(chatId: string, text: string, other?: Record<string, unknown>, signal?: unknown): Promise<unknown>;
}

export interface ChatActionApi {
  sendChatAction(chatId: string, action: 'typing', other?: Record<string, unknown>, signal?: unknown): Promise<unknown>;
}

// The "typing" signal shown while a screenshot is read; with no bot there is nobody to show it to.
export function makeChatAction(
  getApi: () => ChatActionApi | null,
  timeoutMs: number = SEND_TIMEOUT_MS,
): (chatId: string, action: 'typing') => Promise<void> {
  return async (chatId, action) => {
    await getApi()?.sendChatAction(chatId, action, undefined, AbortSignal.timeout(timeoutMs));
  };
}

// The type alone does not stop the third argument (the inline keyboard) being dropped: a
// two-parameter function is still assignable. The `forwards the reply markup` test in
// send.test.ts guards it.
export function makeSend(
  getApi: () => MessageApi | null,
  log: (line: string) => void = console.log,
  timeoutMs: number = SEND_TIMEOUT_MS,
): CaptureDeps['send'] {
  return async (chatId, text, extra) => {
    const api = getApi();
    if (!api) {
      log(`[send:${chatId}] ${text.slice(0, 120)}`);
      return;
    }
    await api.sendMessage(chatId, text, extra, AbortSignal.timeout(timeoutMs));
  };
}
