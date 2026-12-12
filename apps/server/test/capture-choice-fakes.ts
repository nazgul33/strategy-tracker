import type { CaptureChoiceRepo, CaptureChoiceRow, ChoiceAnswer, ChoiceFront, NewCaptureChoice } from '../src/domain/capture-choice'
import type { Expect, IsNever, ArityMismatches } from './type-assert'

/** In-memory parked questions. `createdAt` comes from `now()`, so a test that moves the clock ages them. */
export function makeChoiceFakes(now: () => Date = () => new Date()) {
  const choices: CaptureChoiceRow[] = []
  let lastId = 0 // only goes up, like AUTO_INCREMENT: a deleted question's id is never handed out again
  const stamp = () => now().toISOString().slice(0, 19).replace('T', ' ') // 'YYYY-MM-DD HH:MM:SS', UTC
  const ms = (createdAt: string) => Date.parse(createdAt.replace(' ', 'T') + 'Z')
  const copy = (c: CaptureChoiceRow): CaptureChoiceRow => ({ ...c, image: { ...c.image } })
  // The real repository compares in whole seconds, so the cutoff is floored the same way.
  const from = (cutoff: Date) => Math.floor(cutoff.getTime() / 1000) * 1000
  const open = (cutoff: Date) => choices.filter((x) => x.answer === null && ms(x.createdAt) >= from(cutoff))
  const unfinished = (x: CaptureChoiceRow) => x.answer !== null && x.image.base64 !== ''

  const captureChoiceRepo = {
    async park(c: NewCaptureChoice) {
      const id = Math.max(lastId, ...choices.map((x) => x.id)) + 1 // a test may push rows by hand
      lastId = id
      choices.push(copy({ ...c, id, createdAt: stamp(), askedAt: null, answer: null }))
      return id
    },
    async get(id: number) { const c = choices.find((x) => x.id === id); return c ? copy(c) : null },
    async front(chatId: string, cutoff: Date): Promise<ChoiceFront | null> {
      const c = open(cutoff).filter((x) => x.chatId === chatId).sort((a, b) => a.id - b.id)[0]
      return c ? { id: c.id, messageId: c.messageId, pinnedRunId: c.pinnedRunId, askedAt: c.askedAt } : null
    },
    async markAsked(id: number) {
      const c = choices.find((x) => x.id === id)
      if (c) c.askedAt = stamp()
    },
    async answer(id: number, a: ChoiceAnswer, cutoff: Date) {
      const c = choices.find((x) => x.id === id)
      if (!c || c.answer !== null || ms(c.createdAt) < from(cutoff)) return false
      c.answer = a
      if (a === 'cancel') c.image = { ...c.image, base64: '' } // a new object: a copy handed out by `get` keeps its image
      return true
    },
    async finish(id: number) {
      const c = choices.find((x) => x.id === id)
      if (c) c.image = { ...c.image, base64: '' }
    },
    async listOpen(cutoff: Date) {
      return choices.filter((x) => (x.answer === null || unfinished(x)) && ms(x.createdAt) >= from(cutoff)).map((x) => ({ pinnedRunId: x.pinnedRunId, claimed: x.answer !== null }))
    },
    async requeueUnfinished(live?: (id: number) => boolean) {
      const counts = new Map<string, number>()
      for (const c of choices) {
        if (!unfinished(c) || live?.(c.id)) continue
        c.answer = null
        c.askedAt = null
        counts.set(c.chatId, (counts.get(c.chatId) ?? 0) + 1)
      }
      return [...counts].map(([chatId, count]) => ({ chatId, count }))
    },
    async deleteOlderThan(cutoff: Date) {
      const unanswered = new Map<string, number>()
      for (let i = choices.length - 1; i >= 0; i--) {
        const c = choices[i]!
        if (ms(c.createdAt) >= cutoff.getTime()) continue
        if (c.answer === null) unanswered.set(c.chatId, (unanswered.get(c.chatId) ?? 0) + 1)
        choices.splice(i, 1)
      }
      return [...unanswered].map(([chatId, n]) => ({ chatId, unanswered: n }))
    },
  } satisfies CaptureChoiceRepo

  return { captureChoiceRepo, choices }
}

type _choice = Expect<IsNever<ArityMismatches<{ captureChoiceRepo: ReturnType<typeof makeChoiceFakes>['captureChoiceRepo'] }, { captureChoiceRepo: CaptureChoiceRepo }>>>
