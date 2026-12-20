import { describe, expect, test } from 'bun:test'
import { makeCapture } from './wire-capture-fakes'
import { decide, decideReject, writeOne } from './ib-review-fixture'
import { IB_NO_LOG, MORNING, seedIb, type Harness } from './wire-ib-status-fixture'

const waiting = (h: Harness, runId: number, n: number) => h.repos.ibPendingRepo.insertMany(
  Array.from({ length: n }, (_, i) => ({ runId, captureId: 7, side: 'buy' as const, shares: i + 1, price: 100_000n, fee: null, filledOn: '2026-11-04', dateRead: true, dupPrice: null, orderPrice: null })),
)

describe('/status and the waiting screenshot fills of an IB run', () => {
  test('names the number of waiting rows, in en and ko, and has no such line without one', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await seedIb(h)
    await h.handlers.onStatus('777')
    expect(h.sent[0]!.text).toBe(IB_NO_LOG)
    const [first] = await waiting(h, id, 1)
    await h.handlers.onStatus('777')
    expect(h.sent[1]!.text).toBe(`${IB_NO_LOG}\n1 screenshot fill waits on the run page.`)
    await waiting(h, id, 2)
    await h.handlers.onStatus('777')
    expect(h.sent[2]!.text).toBe(`${IB_NO_LOG}\n3 screenshot fills wait on the run page.`)
    await h.repos.ibPendingRepo.reject(id, first!, decideReject(id, first!))
    await h.handlers.onStatus('777')
    expect(h.sent[3]!.text).toBe(`${IB_NO_LOG}\n2 screenshot fills wait on the run page.`)

    const ko = makeCapture({ runs: [], now: MORNING, lang: 'ko' })
    await waiting(ko, await seedIb(ko), 3)
    await ko.handlers.onStatus('777')
    expect(ko.sent[0]!.text.split('\n').at(-1)).toBe('스크린샷 체결 3건이 런 페이지에서 확인을 기다립니다.')
  })

  test('counts the rows of each run on its own, and a decided row is not counted', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const a = await seedIb(h, 'A')
    const b = await seedIb(h, 'B', 'SOXL')
    await waiting(h, a, 2)
    const waitingId = (await waiting(h, b, 1))[0]!
    await writeOne(h.repos.ibPendingRepo, b, waitingId, { runId: b, side: 'buy', shares: 1, price: 100_000n, fee: 0, filledOn: '2026-11-04', source: 'capture', orderKind: null, orderPrice: null }, decide(b, waitingId))
    await h.handlers.onStatus('777')
    const [first, second] = h.sent[0]!.text.split('\n\n')
    expect(first).toContain('2 screenshot fills wait on the run page.')
    expect(second).not.toContain('screenshot')
  })
})
