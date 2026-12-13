/**
 * Masking step of the operator e2e: a screenshot is masked before it is stored, on the web and on Telegram. The routing and the bot
 * handlers are built here with masking on (the other steps run with it off, over a fake image that cannot be decoded) over the same
 * repositories and a vision fetch of its own that answers one fill and a privacy list over a real PNG. Covers the web upload (the stored
 * image has the band and the capture is masked), a read with no privacy answer (refused, nothing stored), a Telegram photo (parked masked,
 * its mask call a `mask` row, the capture masked) and a failed mask call (nothing parked, the owner told). Leaves nothing pending behind.
 */
import { createHash } from 'node:crypto'
import { createApp, type HttpDeps } from '../apps/server/src/http/app'
import type { getRepos } from '../apps/server/src/db/repos'
import { ACCOUNT, BAND_ROWS, blackRows, grey } from '../apps/server/test/mask-fixtures'
import { makeCaptureHandlers } from '../apps/server/src/wire/capture'
import { makeInlineLane } from '../apps/server/src/wire/capture-lane'
import { makeCaptureRouting } from '../apps/server/src/wire/capture-route'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import type { Pool } from './e2e-price-bars-kit'

const greyPng = async (shade: number): Promise<Buffer> => Buffer.from((await grey('png', shade)).base64, 'base64')

export async function checkMasking(c: E2eCtx, repos: ReturnType<typeof getRepos>, httpDeps: HttpDeps, today: string, pool: Pool): Promise<void> {
  const created = await c.req('POST', '/runs', { name: 'E2E masking', ticker: 'MSKA', poolCents: 1_000_000, costPpm: 1_000 }, c.token)
  c.ok(created.status === 201, 'POST /api/runs MSKA -> 201')
  const runId = ((await jsonOf(created)) as { id: number }).id

  // The vision endpoint of this step: one fill, and the privacy list `mode.priv` (undefined: the model gave no privacy answer).
  const mode: { priv: object[] | undefined; asked: number; shares: number } = { priv: [ACCOUNT], asked: 0, shares: 2 }
  const fetchImpl = (async () => {
    mode.asked++
    const content = JSON.stringify({ fills: [{ side: 'buy', ticker: 'MSKA', shares: mode.shares, price: '50.00', date: today }], ...(mode.priv === undefined ? {} : { private: mode.priv }) })
    return Response.json({ choices: [{ message: { content } }] })
  }) as unknown as typeof fetch
  const getVision = httpDeps.live.vision
  const routeCapture = makeCaptureRouting({ repos, getVision, today: () => today, fetchImpl, maskScreenshots: true })
  const app = createApp({ ...httpDeps, routeCapture })
  const authorization = { authorization: `Bearer ${c.token}` }
  const upload = (bytes: Buffer, name: string) => {
    const form = new FormData()
    form.append('image', new File([new Uint8Array(bytes)], name, { type: 'image/png' }))
    form.append('runId', String(runId))
    return app.request('/api/captures', { method: 'POST', headers: authorization, body: form })
  }
  const q = async <T>(text: string, params: unknown[]): Promise<T[]> => ((await pool.query(text, params)) as [T[], unknown])[0]
  const captureCount = async (): Promise<number> => Number((await q<{ n: number }>('SELECT COUNT(*) AS n FROM captures WHERE run_id = ?', [runId]))[0]!.n)
  const captures0 = await captureCount()

  // ---- web: the stored image has the band, the capture is masked ------------
  const original = await greyPng(200)
  const web = await upload(original, 'masked.png')
  const events = ((await jsonOf(web)) as { events: any[] }).events
  c.ok(web.status === 200 && events.length === 1 && events[0].type === 'outcome' && events[0].outcome.pending?.length === 1, `a masked upload is taken in: ${JSON.stringify(events).slice(0, 160)}`)
  const captureId = events[0].outcome.pending[0].captureId as number
  const image = await app.request(`/api/captures/${captureId}/image`, { headers: authorization })
  const stored = Buffer.from(await image.arrayBuffer())
  c.ok(image.status === 200 && !stored.equals(original), 'GET /captures/:id/image serves bytes that differ from the upload')
  const rows = await blackRows(stored.toString('base64'))
  c.ok(JSON.stringify(rows) === JSON.stringify(BAND_ROWS), `the stored image is black on rows ${BAND_ROWS[0]}..${BAND_ROWS.at(-1)} and nowhere else: ${JSON.stringify(rows)}`)
  const flags = await q<{ masked: number }>('SELECT masked FROM captures WHERE id = ?', [captureId])
  c.ok(flags[0]?.masked === 1, 'the capture row is masked')

  // ---- web: the same screenshot again, with other boxes, is a duplicate (the hash is of what arrived) ----------
  const readsBefore = Number((await q<{ n: number }>('SELECT COUNT(*) AS n FROM capture_reads', []))[0]!.n)
  mode.priv = [{ what: 'account number', box: [100, 300, 600, 340] }]
  const again = ((await jsonOf(await upload(original, 'again.png'))) as { events: any[] }).events
  c.ok(again.length === 1 && again[0].type === 'outcome' && again[0].outcome === 'duplicate', `the same upload with other boxes is a duplicate: ${JSON.stringify(again)}`)
  c.ok(Number((await q<{ n: number }>('SELECT COUNT(*) AS n FROM capture_reads', []))[0]!.n) === readsBefore, 'the duplicate wrote no reads')
  const [{ h }] = await q<{ h: string }>('SELECT image_hash AS h FROM captures WHERE id = ?', [captureId])
  c.ok(h === createHash('sha256').update(original.toString('base64')).digest('hex'), 'the capture carries the hash of the original upload')

  // ---- web: a read with no privacy answer keeps nothing ---------------------
  mode.priv = undefined
  const refused = await upload(await greyPng(190), 'unchecked.png')
  const refusedEvents = ((await jsonOf(refused)) as { events: any[] }).events
  c.ok(refused.status === 200 && JSON.stringify(refusedEvents) === JSON.stringify([{ type: 'not-checked' }]), `a read with no privacy answer -> one not-checked event: ${JSON.stringify(refusedEvents)}`)
  c.ok(await captureCount() === captures0 + 1, 'the refused upload stored no capture')

  // ---- Telegram: parked masked, read from the masked image -------------------
  mode.priv = [ACCOUNT]
  mode.shares = 3 // another fill than the web upload's, or the take-in is a duplicate and keeps no image
  const sent: { text: string; extra?: Record<string, unknown> }[] = []
  const bot = makeCaptureHandlers({
    lane: makeInlineLane(), repos, getVision, today: () => today, allowedChatIds: ['chat-mask'], fetchImpl, maskScreenshots: true,
    send: async (_chat: string, text: string, extra?: Record<string, unknown>) => { sent.push({ text, extra }) },
  })
  const photo = await greyPng(180)
  const callsBefore = mode.asked
  await bot.onPhoto('chat-mask', { base64: photo.toString('base64'), mime: 'image/png' }, undefined, 5)
  const parked = await q<{ id: number; image_base64: string; masked: number }>('SELECT id, image_base64, masked FROM capture_choices WHERE chat_id = ?', ['chat-mask'])
  c.ok(parked.length === 1 && parked[0]!.image_base64 !== photo.toString('base64') && parked[0]!.masked === 1, 'a Telegram photo is parked masked')
  const parkedRows = await blackRows(parked[0]!.image_base64)
  c.ok(JSON.stringify(parkedRows) === JSON.stringify(BAND_ROWS), `the parked image has the band: ${JSON.stringify(parkedRows)}`)
  c.ok(mode.asked === callsBefore + 1, 'the photo cost one vision call (the mask call) before it was parked')
  const markup = sent.at(-1)?.extra?.reply_markup as { inline_keyboard: { callback_data: string }[][] } | undefined
  const choiceId = /^cs:(\d+):m$/.exec(markup?.inline_keyboard[0]?.[0]?.callback_data ?? '')?.[1]
  c.ok(choiceId === String(parked[0]!.id), 'the strategy question follows the park')
  sent.pop()
  await bot.onChoice('chat-mask', `cs:${choiceId}:m`)
  const taken = await q<{ id: number; masked: number; bytes: Buffer }>(
    'SELECT c.id, c.masked, i.bytes FROM captures c JOIN capture_images i ON i.capture_id = c.id WHERE c.run_id = ? AND c.vision_call_id IS NOT NULL ORDER BY c.id DESC LIMIT 1', [runId])
  const takenRows = await blackRows(Buffer.from(taken[0]!.bytes).toString('base64'))
  c.ok(taken[0]?.masked === 1 && JSON.stringify(takenRows) === JSON.stringify(BAND_ROWS), `the capture taken in from the photo is masked and stores the band: ${JSON.stringify(takenRows)}`)
  const purposes = await q<{ purpose: string; outcome: string }>(
    "SELECT purpose, outcome FROM vision_calls WHERE source = 'telegram' AND image_hash = (SELECT image_hash FROM captures WHERE id = ?) ORDER BY id", [taken[0]!.id])
  c.ok(JSON.stringify(purposes.map((p) => [p.purpose, p.outcome])) === JSON.stringify([['mask', 'ok'], ['read', 'ok']]), `a mask call and a read call share the image: ${JSON.stringify(purposes)}`)

  // ---- Telegram: a failed mask call parks nothing ----------------------------
  mode.priv = undefined
  sent.length = 0
  await bot.onPhoto('chat-mask', { base64: (await greyPng(170)).toString('base64'), mime: 'image/png' }, undefined, 6)
  const left = await q<{ n: number }>('SELECT COUNT(*) AS n FROM capture_choices WHERE chat_id = ?', ['chat-mask'])
  c.ok(Number(left[0]!.n) === 1, 'no second row was parked for the photo that could not be checked')
  c.ok(sent.length === 1 && sent[0]!.text === 'The screenshot could not be checked for personal data, so it was not kept. Send it again.', `the owner is told the photo was not kept: ${JSON.stringify(sent.map((m) => m.text))}`)

  // ---- cleanup: nothing pending from this step ------------------------------
  const pending = (await jsonOf(await c.req('GET', '/pending', undefined, c.token))) as Array<{ id: number; runId: number }>
  for (const row of pending.filter((r) => r.runId === runId)) {
    const rej = await c.req('POST', `/pending/${row.id}/reject`, {}, c.token)
    c.ok(rej.status === 200, `reject masking pending row ${row.id} -> 200`)
  }
}
