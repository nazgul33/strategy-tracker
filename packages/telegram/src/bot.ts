import { MAX_IMAGE_BYTES } from '@st/core'
import { Bot } from 'grammy'

import { langOf, t } from './i18n'
import type { Lang, LangSource } from './i18n'

export const PHOTO_DOWNLOAD_TIMEOUT_MS = 30_000

async function readCapped(res: Response, cap: number): Promise<Buffer> {
  if (!res.body) {
    const all = Buffer.from(await res.arrayBuffer())
    if (all.length > cap) throw new Error('photo too large')
    return all
  }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > cap) {
      await reader.cancel().catch(() => {})
      throw new Error('photo too large')
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

export interface BotDeps {
  /** The file download's fetch; defaults to the global one. */
  fetchImpl?: typeof fetch
  /** The time limit of getFile plus the download; defaults to `PHOTO_DOWNLOAD_TIMEOUT_MS`. */
  downloadTimeoutMs?: number
  token: string
  allowedChatIds: string[]
  lang?: LangSource
  onPhoto(chatId: string, image: { base64: string; mime: string }, caption?: string, messageId?: number): Promise<void> | void
  onConfirm(chatId: string, cbData: string, approved: boolean): Promise<void> | void
  onChoice(chatId: string, cbData: string): Promise<void> | void
  /** A pressed Infinite Buying button: every callback whose data starts with `ib:`. */
  onIbAction(chatId: string, cbData: string): Promise<void> | void
  /** A pressed button of the split calendar's refusal question: every callback whose data starts with `sc:`. */
  onSplitCalendarAnswer?(chatId: string, cbData: string): Promise<void> | void
  /** A pressed button of a split hold question (MR and VR): every callback whose data starts with `sp:`. */
  onSplitHold?(chatId: string, cbData: string): Promise<void> | void
  /** A pressed button of a broker routing question: every callback whose data starts with `bk:`. */
  onBrokerAction?(chatId: string, cbData: string): Promise<void> | void
  onStatus(chatId: string): Promise<void> | void
  onOrders(chatId: string): Promise<void> | void
  /** True when the chat has a parked screenshot: the handler has already replied and the update must have no other effect. */
  blocked(chatId: string): Promise<boolean> | boolean
}

/** How many albums of image files the bot remembers having answered, so that an album gets one photo-as-file line. */
export const ALBUMS_REMEMBERED = 100

export function createBot(deps: BotDeps): Bot {
  const bot = new Bot(deps.token)
  // The albums (chat and media_group_id) already answered, oldest first; in memory, so a restart may answer one again.
  const albumsAnswered = new Set<string>()
  const langNow = (): Lang => langOf(deps.lang ?? 'en')
  const allowed = new Set(deps.allowedChatIds)

  function gate(chatId: string): boolean {
    return allowed.has(chatId)
  }

  bot.command('start', async (ctx) => {
    const chatId = String(ctx.chat?.id ?? '')
    if (!gate(chatId) || (await deps.blocked(chatId))) return
    await ctx.reply(t('start', langNow()))
  })
  bot.command('status', async (ctx) => {
    const chatId = String(ctx.chat?.id ?? '')
    if (!gate(chatId) || (await deps.blocked(chatId))) return
    await deps.onStatus(chatId)
  })
  bot.command('orders', async (ctx) => {
    const chatId = String(ctx.chat?.id ?? '')
    if (!gate(chatId) || (await deps.blocked(chatId))) return
    await deps.onOrders(chatId)
  })
  bot.command('help', async (ctx) => {
    const chatId = String(ctx.chat?.id ?? '')
    if (!gate(chatId) || (await deps.blocked(chatId))) return
    await ctx.reply(t('help', langNow()))
  })

  bot.on('message:photo', async (ctx) => {
    const chatId = String(ctx.chat?.id ?? '')
    if (!gate(chatId)) return
    const photos = ctx.message?.photo
    if (!photos || photos.length === 0) return
    const photo = photos[photos.length - 1]
    let base64: string
    let mime: string
    try {
      if ((photo.file_size ?? 0) > MAX_IMAGE_BYTES) throw new Error('photo too large')
      // One deadline for getFile and the download; grammY types the signal as its own shim.
      const signal = AbortSignal.timeout(deps.downloadTimeoutMs ?? PHOTO_DOWNLOAD_TIMEOUT_MS)
      const file = await ctx.api.getFile(photo.file_id, signal as never)
      const url = `https://api.telegram.org/file/bot${deps.token}/${file.file_path}`
      const res = await (deps.fetchImpl ?? fetch)(url, { signal })
      if (!res.ok) {
        await res.body?.cancel().catch(() => {})
        throw new Error(`HTTP ${res.status}`)
      }
      if (Number(res.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) {
        await res.body?.cancel().catch(() => {})
        throw new Error('photo too large')
      }
      base64 = (await readCapped(res, MAX_IMAGE_BYTES)).toString('base64')
      // Bot API 9 dropped mime_type from File — photos always arrive as JPEG.
      mime = (file as { mime_type?: string }).mime_type ?? 'image/jpeg'
    } catch (e) {
      console.error('[bot] photo download failed:', String(e))
      try {
        await ctx.reply(t('photo-download-failed', langNow()))
      } catch (replyError) {
        console.error('[bot] photo download reply failed:', String(replyError))
      }
      return
    }
    await deps.onPhoto(chatId, { base64, mime }, ctx.message?.caption, ctx.message?.message_id)
  })

  bot.on('message:document', async (ctx) => {
    const chatId = String(ctx.chat?.id ?? '')
    if (!gate(chatId) || (await deps.blocked(chatId))) return
    if (!(ctx.message?.document?.mime_type ?? '').startsWith('image/')) return
    const album = ctx.message?.media_group_id
    if (album !== undefined) {
      const key = `${chatId}:${album}`
      if (albumsAnswered.has(key)) return
      albumsAnswered.add(key)
      if (albumsAnswered.size > ALBUMS_REMEMBERED) albumsAnswered.delete(albumsAnswered.values().next().value as string)
    }
    try {
      await ctx.reply(t('photo-as-file', langNow()))
    } catch (e) {
      console.error('[bot] photo-as-file reply failed:', String(e))
    }
  })

  bot.on('callback_query:data', async (ctx) => {
    const chatId = String(ctx.chat?.id ?? '')
    if (!gate(chatId)) return
    const data = ctx.callbackQuery?.data ?? ''
    try {
      await ctx.answerCallbackQuery()
    } catch (e) {
      console.error('[bot] answerCallbackQuery failed:', String(e))
    }
    if (data.startsWith('cs:')) {
      // Taken off before the choice is handled: reading a screenshot can take a minute, and a second press in that time adds nothing.
      try {
        await ctx.editMessageReplyMarkup()
      } catch (e) {
        console.error('[bot] removing the strategy question buttons failed:', String(e))
      }
      await deps.onChoice(chatId, data)
    } else if (data.startsWith('sc:')) {
      // The split calendar's question is answered once: its buttons come off first, and a parked screenshot does not matter to it.
      try {
        await ctx.editMessageReplyMarkup()
      } catch (e) {
        console.error('[bot] removing the split calendar question buttons failed:', String(e))
      }
      await deps.onSplitCalendarAnswer?.(chatId, data)
    } else if (data.startsWith('bk:')) {
      // A routing answer counts once: its buttons come off first, and a parked screenshot does not matter to it.
      try {
        await ctx.editMessageReplyMarkup()
      } catch (e) {
        console.error('[bot] removing the routing question buttons failed:', String(e))
      }
      await deps.onBrokerAction?.(chatId, data)
    } else if (await deps.blocked(chatId)) return
    else if (data.startsWith('ib:')) await deps.onIbAction(chatId, data)
    else if (data.startsWith('sp:')) await deps.onSplitHold?.(chatId, data)
    else await deps.onConfirm(chatId, data, data.startsWith('yes:'))
  })

  // Registered last: it sees only what the handlers above did not take (plain text, unknown commands, stickers).
  bot.on('message', async (ctx) => {
    const chatId = String(ctx.chat?.id ?? '')
    if (!gate(chatId)) return
    await deps.blocked(chatId)
  })

  // grammY's default rethrows a handler error out of long polling and ends it for good
  bot.catch((err) => console.error('[bot] update failed:', String(err.error)))

  return bot
}

export function buildPendingKeyboard(id: string) {
  return {
    inline_keyboard: [[{ text: 'Yes', callback_data: `yes:${id}` }, { text: 'No', callback_data: `no:${id}` }]],
  }
}

/** Two rows: Mean reversion, VR, IB (`cs:<id>:m`, `:v`, `:i`); then Cancel (`cs:<id>:x`). */
export function buildChoiceKeyboard(id: string, labels: { mr: string; vr: string; ib: string; cancel: string }) {
  return {
    inline_keyboard: [
      [
        { text: labels.mr, callback_data: `cs:${id}:m` },
        { text: labels.vr, callback_data: `cs:${id}:v` },
        { text: labels.ib, callback_data: `cs:${id}:i` },
      ],
      [{ text: labels.cancel, callback_data: `cs:${id}:x` }],
    ],
  }
}

/**
 * One row per split, in the order given; a press comes back as `ib:s:<runId>:<effectiveOn>`.
 * Then one row for the assumed fills when `fills` is given: `ib:f:<runId>:<through>`.
 */
export function buildIbOrdersKeyboard(runId: number, splits: { effectiveOn: string; label: string }[], fills: { through: string; label: string } | null) {
  return {
    inline_keyboard: [
      ...splits.map((s) => [{ text: s.label, callback_data: `ib:s:${runId}:${s.effectiveOn}` }]),
      ...(fills === null ? [] : [[{ text: fills.label, callback_data: `ib:f:${runId}:${fills.through}` }]]),
    ],
  }
}

/** Under the closed-market message: one "The market is open" row per waiting run; a press comes back as `ib:mo:<runId>:<date>`. */
export function buildIbMarketOpenKeyboard(rows: { runId: number; label: string }[], date: string) {
  return { inline_keyboard: rows.map((r) => [{ text: r.label, callback_data: `ib:mo:${r.runId}:${date}` }]) }
}

/** The warning before a press ends a cycle: one row, Confirm (`confirmData`: `ib:fc:<runId>:<date>:<token>` or `ib:sc:<runId>:<date>:<token>`, the token of the warning's end, at most 40 bytes) and Cancel (`ib:x:<runId>`). */
export function buildIbCycleEndKeyboard(runId: number, confirmData: string, labels: { confirm: string; cancel: string }) {
  return {
    inline_keyboard: [[
      { text: labels.confirm, callback_data: confirmData },
      { text: labels.cancel, callback_data: `ib:x:${runId}` },
    ]],
  }
}

/** One row for the split calendar's refusal question: Accept (`sc:a:<token>`) and Keep refusing (`sc:k:<token>`), the token being the 12 hex characters of the stored state. */
export function buildSplitCalendarRefusalKeyboard(token: string, labels: { accept: string; keep: string }) {
  return {
    inline_keyboard: [[
      { text: labels.accept, callback_data: `sc:a:${token}` as const },
      { text: labels.keep, callback_data: `sc:k:${token}` as const },
    ]] satisfies [[{ text: string; callback_data: `sc:a:${string}` }, { text: string; callback_data: `sc:k:${string}` }]],
  }
}

/**
 * One row for a split hold question: Confirm (`sp:c:<runId>:<day>:<cents>:<sharesAfter>`, the cash in lieu and the share count the question
 * shows, which the press must find unchanged) and No split (`sp:n:<runId>:<day>`); the day is the hold's split day.
 */
export function buildSplitHoldKeyboard(
  runId: number, effectiveOn: string, cashInLieuCents: number, sharesAfter: number, labels: { confirm: string; none: string },
) {
  return {
    inline_keyboard: [[
      { text: labels.confirm, callback_data: `sp:c:${runId}:${effectiveOn}:${cashInLieuCents}:${sharesAfter}` },
      { text: labels.none, callback_data: `sp:n:${runId}:${effectiveOn}` },
    ]],
  }
}

/** The one button of the question for a hold with no ratio: No split (`sp:n:<runId>:<day>`); there is no Confirm, as there are no figures to confirm. */
export function buildSplitHoldNoneKeyboard(runId: number, effectiveOn: string, label: string) {
  return { inline_keyboard: [[{ text: label, callback_data: `sp:n:${runId}:${effectiveOn}` }]] }
}

/** One row under a message of a paused run: Resume (`sp:r:<runId>:<day>`), Count the split (`sp:k:`) and No split, I am sure (`sp:s:`). */
export function buildSplitPauseKeyboard(runId: number, effectiveOn: string, buttons: { press: 'r' | 'k' | 's'; label: string }[]) {
  return { inline_keyboard: [buttons.map((b) => ({ text: b.label, callback_data: `sp:${b.press}:${runId}:${effectiveOn}` }))] }
}
