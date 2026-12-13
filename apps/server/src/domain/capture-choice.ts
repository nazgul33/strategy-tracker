import type { ISODate } from '@st/core'

export type ChoiceAnswer = 'mr' | 'vr' | 'ib' | 'cancel' | 'pinned'
export const CHOICE_TTL_MS = 24 * 60 * 60 * 1000
export interface CaptureChoiceRow {
  id: number; chatId: string
  messageId: number | null // the photo's Telegram message id
  pinnedRunId: number | null // a photo that names a run; null for a photo that needs the question
  image: { base64: string; mime: string } // the identical base64 text that was parked; '' once the take-in finished (at once for Cancel)
  receivedOn: ISODate; createdAt: string; askedAt: string | null; answer: ChoiceAnswer | null
  /** The parked image was masked when it arrived: `true` a band was applied, `false` none was needed; null: parked unchecked, so its read masks it. */
  masked?: boolean | null
  /** The SHA-256 of the photo as it arrived, before it was masked (null or absent: parked before it was kept; the read hashes what it is given). */
  imageHash?: string | null
}
export type NewCaptureChoice = Pick<CaptureChoiceRow, 'chatId' | 'messageId' | 'pinnedRunId' | 'image' | 'receivedOn'> & { masked?: boolean | null; imageHash?: string | null }
export type ChoiceFront = Pick<CaptureChoiceRow, 'id' | 'messageId' | 'pinnedRunId' | 'askedAt'>
export interface CaptureChoiceRepo {
  park(c: NewCaptureChoice): Promise<number>
  get(id: number): Promise<CaptureChoiceRow | null>
  /** The chat's oldest unanswered row created at or after the cutoff, without its image. */
  front(chatId: string, cutoff: Date): Promise<ChoiceFront | null>
  markAsked(id: number): Promise<void>
  /** True only for the call that moved the row from open to answered, and only a row created at or after the cutoff (a row older than that is the 24-hour rule's, whether or not a sweep has deleted it yet). The image stays (a crash mid take-in must not lose the photo) except for `cancel`, which empties it in the same step. */
  answer(id: number, answer: ChoiceAnswer, cutoff: Date): Promise<boolean>
  /** Empties the image of a claimed row once its take-in has run (taken in, or failed and reported). */
  finish(id: number): Promise<void>
  /** Deletes rows created before the cutoff. Returns, per chat, how many of them were unanswered (chats with none are left out). */
  deleteOlderThan(cutoff: Date): Promise<{ chatId: string; unanswered: number }[]>
  /** Rows created at or after the cutoff, in any chat, that are unanswered or claimed but unfinished (answered, image still held), each with the run its caption named (null: none) and whether it is claimed (its take-in is under way). */
  listOpen(cutoff: Date): Promise<{ pinnedRunId: number | null; claimed: boolean }[]>
  /** Resets `answer`, `answered_at` and `asked_at` of every claimed but unfinished row, so it is asked about again; a row `live` answers true for (its read is queued or starting in this process) is left alone, and `live` is asked after the rows are locked. Returns the count per chat. */
  requeueUnfinished(live?: (id: number) => boolean): Promise<{ chatId: string; count: number }[]>
}
