import type { ISODate } from '@st/core'

export type ChoiceAnswer = 'mr' | 'vr' | 'ib' | 'cancel' | 'pinned'
export const CHOICE_TTL_MS = 24 * 60 * 60 * 1000
export interface CaptureChoiceRow {
  id: number; chatId: string
  messageId: number | null // the photo's Telegram message id
  pinnedRunId: number | null // a photo that names a run; null for a photo that needs the question
  image: { base64: string; mime: string } // the identical base64 text that was parked; '' once answered
  receivedOn: ISODate; createdAt: string; askedAt: string | null; answer: ChoiceAnswer | null
}
export type NewCaptureChoice = Pick<CaptureChoiceRow, 'chatId' | 'messageId' | 'pinnedRunId' | 'image' | 'receivedOn'>
export type ChoiceFront = Pick<CaptureChoiceRow, 'id' | 'messageId' | 'pinnedRunId' | 'askedAt'>
export interface CaptureChoiceRepo {
  park(c: NewCaptureChoice): Promise<number>
  get(id: number): Promise<CaptureChoiceRow | null>
  /** The chat's oldest unanswered row created at or after the cutoff, without its image. */
  front(chatId: string, cutoff: Date): Promise<ChoiceFront | null>
  markAsked(id: number): Promise<void>
  /** True only for the call that moved the row from open to answered; the same step empties the image. */
  answer(id: number, answer: ChoiceAnswer): Promise<boolean>
  /** Deletes rows created before the cutoff. Returns, per chat, how many of them were unanswered (chats with none are left out). */
  deleteOlderThan(cutoff: Date): Promise<{ chatId: string; unanswered: number }[]>
  /** Unanswered rows created at or after the cutoff, in any chat. */
  countOpen(cutoff: Date): Promise<number>
}
