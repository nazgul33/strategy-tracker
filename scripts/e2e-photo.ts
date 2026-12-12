import type { makeCaptureHandlers } from '../apps/server/src/wire/capture'
import type { E2eCtx, VisionFill } from './e2e-ctx'

type Msg = { text: string; extra?: Record<string, unknown> }

/** A PNG-typed upload whose bytes are `text`; distinct text is a distinct screenshot to the hash guard. */
export const pngOf = (text: string, name: string) => new File([Buffer.from(text)], name, { type: 'image/png' })

/** The multipart form of `POST /api/captures`: the image, pinned to a run or scoped to a strategy (or neither). */
export function formOf(image: File, target?: { runId: number } | { strategy: 'mr' | 'vr' }): FormData {
  const form = new FormData()
  form.append('image', image)
  if (target && 'runId' in target) form.append('runId', String(target.runId))
  if (target && 'strategy' in target) form.append('strategy', target.strategy)
  return form
}

/** ctx.photo: sends an un-pinned photo, answers the strategy question, and removes the question from `captureMsgs`. */
export function makePhoto(
  capture: Pick<ReturnType<typeof makeCaptureHandlers>, 'onPhoto' | 'onChoice'>,
  captureMsgs: Msg[],
  setFills: (fills?: VisionFill[]) => void,
): E2eCtx['photo'] {
  return async (fills, image, strategy = 'mr') => {
    setFills(fills)
    try {
      await capture.onPhoto('chat-1', image, 'NVDA 11/9 broker fill')
      const markup = captureMsgs.at(-1)?.extra?.reply_markup as { inline_keyboard: { callback_data: string }[][] } | undefined
      const id = /^cs:(\d+):m$/.exec(markup?.inline_keyboard[0]?.[0]?.callback_data ?? '')?.[1]
      if (!id) throw new Error('E2E FAILED: the photo was not asked about')
      captureMsgs.pop()
      await capture.onChoice('chat-1', `cs:${id}:${{ mr: 'm', vr: 'v', ib: 'i' }[strategy]}`)
    } finally {
      setFills()
    }
  }
}
