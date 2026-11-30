import type { makeCaptureHandlers } from '../apps/server/src/wire/capture'
import type { E2eCtx, VisionFill } from './e2e-ctx'

type Msg = { text: string; extra?: Record<string, unknown> }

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
