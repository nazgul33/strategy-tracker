import { expect } from 'bun:test'

/** Sends `send({})`; on 409 ib-cycle-ends sends `send({ acceptCycleEnd: body.token })` and answers that; otherwise answers the first answer. */
export async function acceptEnd<R extends { status: number; body: any }>(send: (accept: { acceptCycleEnd?: string }) => Promise<R>): Promise<R> {
  const asked = await send({})
  if (asked.status !== 409 || asked.body?.error !== 'ib-cycle-ends') return asked
  return send({ acceptCycleEnd: asked.body.token })
}

/** The 409 body a test compares whole: `{ error: 'ib-cycle-ends', endsOn, seq, book, token: expect.stringMatching(/^[0-9a-f]{12}$/), leaves }`. */
export const endsBody = (endsOn: string, seq: number, book: unknown[], leaves: string[] = []): Record<string, unknown> =>
  ({ error: 'ib-cycle-ends', endsOn, seq, book, token: expect.stringMatching(/^[0-9a-f]{12}$/), leaves })
