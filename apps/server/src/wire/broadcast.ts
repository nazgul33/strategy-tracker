// Notifications rows carry this chat id when no Telegram chat is allowed. The web
// app compares against the literal 'web' (NoticeList) and cannot import this.
export const WEB_ONLY_CHAT_ID = 'web'

// Generic over the run id so a caller whose repo only takes numeric run ids (booking notifier) stays sound.
export interface BroadcastDeps<R extends number | null = number | null> {
  allowedChatIds: string[]
  send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  notificationRepo: { insert(n: { runId: R; chatId: string; text: string }): Promise<unknown> }
}

export interface NoticeLog {
  kind: string                      // e.g. 'digest', 'closed', 'sell-attributed'
  label?: string                    // console.error prefix, default 'notice failed:'
  // merged into the logged object, e.g. { orderId }; cannot shadow the keys the logger sets itself
  extra?: Record<string, unknown> & { runId?: never; chatId?: never; part?: never }
}

// A plain string is recorded and sent as is. The object form records `record` once per chat
// and sends every entry of `send` as its own message (a digest longer than one Telegram message).
// `extra` (e.g. an inline keyboard) goes with the last entry only, as the send's third argument.
export type NoticeText = string | { record: string; send: string[]; extra?: Record<string, unknown> }

// Records one notice in the notifications table (one row per allowed chat, all rows first,
// so a broadcast's rows stay adjacent in the feed) and then sends it to every allowed chat.
// With no allowed chat the notice still gets one row (chat id 'web') so a web-only
// operator sees it. Every failure (insert, or each part's send) is logged
// and never hides the rest; this function never rejects. The result tells a caller
// whether the notice was fully delivered (failed) and whether any copy of it was
// recorded (recorded), e.g. before it marks what the notice named as reported.
export interface NoticeResult {
  /** failed inserts plus part sends that threw */
  failed: number
  /** notification rows written; 0 means no copy of the notice exists */
  recorded: number
  /** allowed chats that got every part (each chunk, the buttons with the last); 0 with none allowed */
  delivered: number
}

export async function broadcastNotice<R extends number | null>(
  deps: BroadcastDeps<R>, runId: R, text: NoticeText, log: NoticeLog,
): Promise<NoticeResult> {
  const { record, send, extra } = typeof text === 'string' ? { record: text, send: [text], extra: undefined } : text
  let failed = 0
  let recorded = 0
  const fail = (chatId: string, e: unknown, part?: number) => {
    failed++
    console.error(
      log.label ?? 'notice failed:',
      log.kind,
      { runId, ...log.extra, chatId, ...(part === undefined ? {} : { part }) },
      String(e),
    )
  }
  if (deps.allowedChatIds.length === 0) {
    try {
      await deps.notificationRepo.insert({ runId, chatId: WEB_ONLY_CHAT_ID, text: record })
      recorded++
    } catch (e) {
      fail(WEB_ONLY_CHAT_ID, e)
    }
    return { failed, recorded, delivered: 0 }
  }
  for (const chatId of deps.allowedChatIds) {
    try {
      await deps.notificationRepo.insert({ runId, chatId, text: record })
      recorded++
    } catch (e) {
      fail(chatId, e)
    }
  }
  let delivered = 0
  for (const chatId of deps.allowedChatIds) {
    let whole = true
    for (const [i, part] of send.entries()) {
      try {
        if (extra !== undefined && i === send.length - 1) await deps.send(chatId, part, extra)
        else await deps.send(chatId, part)
      } catch (e) {
        whole = false
        fail(chatId, e, send.length > 1 ? i + 1 : undefined)
      }
    }
    if (whole) delivered++
  }
  return { failed, recorded, delivered }
}
