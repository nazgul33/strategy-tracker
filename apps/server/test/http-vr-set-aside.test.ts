import { describe, test, expect } from 'bun:test'
import type { RawFill } from '@st/ingest'
import { ingestVrCapture } from '../src/domain/vr/capture'
import { createRun, json } from './http-fakes'
import { fill, img } from './vr-reads-fixture'
import { newVrRun, seedCycle, seedFill, vrSetup } from './vr-http-fixture'
import { httpBook, httpShown } from './vr-http-press'

const NOT_FOUND = { status: 404, body: { error: 'not found' } }

/** A run with a cycle, one booked fill and a screenshot whose fill was taken as the same (set aside); `extra` fills of the screenshot become waiting rows. */
async function withAside(extra: RawFill[] = [], aside = true) {
  const s = await vrSetup()
  const id = await newVrRun(s)
  await seedCycle(s, id)
  await seedFill(s, id, 'buy', 3, 443_900n, 0, '2026-11-09')
  const run = (await s.f.repos.vrRunRepo.get(id))!
  const fills = aside ? [fill({ fee: '0.32' }), ...extra] : extra
  await ingestVrCapture(run, img(1), fills, { repos: s.f.repos, today: '2026-11-10', call: { id: 1, positionOf: (f) => fills.indexOf(f) } })
  s.f.records.captureRuns.set(1, id)
  const read = s.f.records.reads.find((r) => r.disposition === 'set-aside')!
  return { ...s, id, base: `/api/vr/runs/${id}/pending`, read }
}

describe('GET /api/vr/runs/:id/pending/set-aside', () => {
  test('lists the set-aside reads in the wire shape, prices as strings', async () => {
    const s = await withAside()
    const res = await s.req('GET', `${s.base}/set-aside`)
    expect(res.status).toBe(200)
    expect(Object.keys(res.body[0]).sort()).toEqual(['captureId', 'fee', 'filledOn', 'hasImage', 'matched', 'orderPrice', 'price', 'readId', 'setAsideUntil', 'shares', 'side'])
    expect(res.body).toEqual([{
      readId: s.read.id, captureId: 1, side: 'buy', shares: 3, price: '443900', fee: 32, filledOn: '2026-11-09', orderPrice: null, setAsideUntil: '2026-11-16', hasImage: true,
      matched: { kind: 'booked', day: '2026-11-09', shares: 3, price: '443900', orderPrice: null },
    }])
  })

  test('answers 404 for an MR run, a malformed id and an unknown run, 401 without a token', async () => {
    const s = await withAside()
    const mr = await createRun(s.app, s.auth, { name: 'mr', ticker: 'AAPL', costPpm: 0, poolCents: 100 })
    for (const rid of [mr, 'abc', 999_999]) expect(await s.req('GET', `/api/vr/runs/${rid}/pending/set-aside`)).toEqual(NOT_FOUND)
    for (const [method, path] of [['GET', `${s.base}/set-aside`], ['POST', `${s.base}/set-aside/${s.read.id}/bring-back`]] as const) {
      expect((await s.app.request(path, { method, headers: json })).status).toBe(401)
    }
  })
})

describe('POST /api/vr/runs/:id/pending/set-aside/:readId/bring-back', () => {
  test('creates a waiting row, answers its id, and the read is no longer listed', async () => {
    const s = await withAside()
    const res = await s.req('POST', `${s.base}/set-aside/${s.read.id}/bring-back`)
    expect(res.status).toBe(201)
    const pending = await httpShown(s.req, s.id)
    expect(res.body).toEqual({ pendingId: pending[0].id })
    expect(pending[0]).toMatchObject({ shares: 3, price: '443900', dupPrice: '443900', dupOf: { kind: 'booked' }, hasImage: true })
    expect((await s.req('GET', `${s.base}/set-aside`)).body).toEqual([])
  })

  test('a second bring back, an unknown read and a closed run', async () => {
    const s = await withAside()
    expect((await s.req('POST', `${s.base}/set-aside/${s.read.id}/bring-back`)).status).toBe(201)
    expect(await s.req('POST', `${s.base}/set-aside/${s.read.id}/bring-back`)).toEqual({ status: 409, body: { error: 'vr-not-set-aside' } })
    expect(await s.req('POST', `${s.base}/set-aside/999/bring-back`)).toEqual(NOT_FOUND)
    expect(await s.req('POST', `${s.base}/set-aside/abc/bring-back`)).toEqual(NOT_FOUND)
    const closed = await withAside()
    await closed.f.repos.vrRunRepo.updateStatus(closed.id, 'closed')
    expect(await closed.req('POST', `${closed.base}/set-aside/${closed.read.id}/bring-back`)).toEqual({ status: 409, body: { error: 'run-closed' } })
    expect((await closed.req('GET', `${closed.base}/set-aside`)).body).toHaveLength(1)
  })
})

describe('keepImage on the VR decisions', () => {
  const second = fill({ shares: 5, price: '44.00' })
  const third = fill({ shares: 6, price: '43.00' })

  test('a booking that keeps the screenshot keeps it; without it the screenshot goes with the last row', async () => {
    const s = await withAside([second], false)
    const [row] = await httpShown(s.req, s.id)
    const kept = await httpBook(s.req, s.id, [row!.id], [row!.id])
    expect(kept.status).toBe(200)
    expect(kept.body.days.map((d: { status: string }) => d.status)).toEqual(['done'])
    expect(s.f.captureImages.map((i) => i.keep)).toEqual([true])
    expect(s.f.records.decisions).toMatchObject([{ outcome: 'confirmed' }])
    const plain = await withAside([second], false)
    const [other] = await httpShown(plain.req, plain.id)
    const booked = await httpBook(plain.req, plain.id, [other!.id])
    expect(booked.status).toBe(200)
    expect(booked.body.days.map((d: { status: string }) => d.status)).toEqual(['done'])
    expect(plain.f.captureImages).toHaveLength(0)
    expect(plain.f.records.decisions).toHaveLength(1)
  })

  test('a reject with keepImage true keeps the screenshot and records a rejected decision', async () => {
    const s = await withAside([second], false)
    const [row] = await httpShown(s.req, s.id)
    expect(await s.req('POST', `${s.base}/${row!.id}/reject`, { keepImage: true })).toEqual({ status: 204, body: null })
    expect(s.f.captureImages.map((i) => i.keep)).toEqual([true])
    expect(s.f.records.decisions).toMatchObject([{ outcome: 'rejected', final: null }])
  })

  test('any keepImage but true keeps nothing on a reject', async () => {
    const s = await withAside([second, third], false)
    const [row] = await httpShown(s.req, s.id)
    expect((await s.req('POST', `${s.base}/${row!.id}/reject`, { keepImage: 'yes' })).status).toBe(204)
    expect(s.f.captureImages.map((i) => i.keep)).toEqual([false])
  })

  test('the view says edited after an edit and imageKept after a keep', async () => {
    const s = await withAside([second, third], false)
    const [a, b] = await httpShown(s.req, s.id)
    expect([a!.edited, a!.imageKept]).toEqual([false, false])
    expect((await s.req('PUT', `${s.base}/${a!.id}`, { side: 'buy', shares: 9, price: '44.00', filledOn: '2026-11-09' })).status).toBe(204)
    expect((await s.req('POST', `${s.base}/${b!.id}/reject`, { keepImage: true })).status).toBe(204)
    const [left] = await httpShown(s.req, s.id)
    expect([left!.id, left!.edited, left!.imageKept]).toEqual([a!.id, true, true])
  })

  test('the press writes the decisions and keeps a screenshot only when it is ticked', async () => {
    const press = async (keepTicked: boolean) => {
      const s = await withAside([second], false)
      const view = (await s.req('GET', `${s.base}/view`)).body
      const groups = view.groups.map((g: { day: string; side: string; version: string; lines: { left: { key: string } }[] }) => ({
        day: g.day, side: g.side, version: g.version, take: g.lines.map((l) => ({ key: l.left.key })), delete: [], keep: keepTicked ? g.lines.map((l) => l.left.key) : [],
      }))
      const res = await s.req('POST', `${s.base}/confirm-checked`, { groups, keepImage: true })
      expect(res.status).toBe(200)
      expect(s.f.records.decisions).toHaveLength(1)
      return s.f.captureImages.map((i) => i.keep)
    }
    expect(await press(false)).toEqual([])
    expect(await press(true)).toEqual([true])
  })
})
