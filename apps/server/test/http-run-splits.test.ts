import { describe, expect, spyOn, test } from 'bun:test'
import { DAY, PREFILL, mrWorld, vrWorld } from './run-split-answer-fixture'

const confirm = { effectiveOn: DAY, kind: 'confirmed', sharesBefore: 45, cashInLieuCents: 2500 }

describe('GET /api/runs/:id/split', () => {
  test('an MR run: the hold, the pre-fill and the answers', async () => {
    const m = await mrWorld()
    const res = await m.call('GET', `/runs/${m.runId}/split`)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      hold: { effectiveOn: DAY, numerator: 1, denominator: 10, recorded: false, source: 'calendar', found: 'due', seen: null, question: true },
      question: true, fillsAfter: [], prefill: PREFILL, answers: [],
    })
  })

  test('a VR id on the same path', async () => {
    const v = await vrWorld()
    const res = await v.call('GET', `/runs/${v.runId}/split`)
    expect(res.status).toBe(200)
    expect(res.body.prefill).toEqual(PREFILL)
  })

  test('answers carry no state_before blob', async () => {
    const m = await mrWorld()
    await m.call('POST', `/runs/${m.runId}/split-answers`, confirm)
    const { body } = await m.call('GET', `/runs/${m.runId}/split`)
    expect(body.hold).toBeNull()
    expect(body.answers).toHaveLength(1)
    expect(body.answers[0]).toMatchObject({ kind: 'confirmed', effectiveOn: DAY, sharesAfter: 4, cashInLieuCents: 2500, sharesBefore: 45 })
    expect('stateBefore' in body.answers[0]).toBe(false)
  })

  test('404 for a run of neither strategy and for a bad id', async () => {
    const m = await mrWorld()
    expect((await m.call('GET', '/runs/987654/split')).status).toBe(404)
    expect((await m.call('GET', '/runs/abc/split')).status).toBe(404)
  })
})

describe('POST /api/runs/:id/split-answers', () => {
  test('confirm answers 201 with the stored answer, and the state moved', async () => {
    const m = await mrWorld()
    const res = await m.call('POST', `/runs/${m.runId}/split-answers`, confirm)
    expect(res.status).toBe(201)
    expect(res.body.answer).toMatchObject({ kind: 'confirmed', sharesAfter: 4, cashInLieuCents: 2500 })
    expect(m.f.states.get(m.runId)!.cashCents).toBe(102_500)
  })

  test('edit and none on a VR run', async () => {
    const v = await vrWorld()
    const edit = await v.call('POST', `/runs/${v.runId}/split-answers`, { ...confirm, kind: 'edited', sharesAfter: 5, cashInLieuCents: 300 })
    expect(edit.status).toBe(201)
    expect(edit.body.answer).toMatchObject({ kind: 'edited', sharesAfter: 5, cashInLieuCents: 300 })
    const none = await vrWorld()
    expect((await none.call('POST', `/runs/${none.runId}/split-answers`, { ...confirm, kind: 'none' })).body.answer.kind).toBe('none')
  })

  test('afterSplitAnswer is called with the run id after the answer', async () => {
    const calls: number[] = []
    const m = await mrWorld({ afterSplitAnswer: async (id) => { calls.push(id) } })
    await m.call('POST', `/runs/${m.runId}/split-answers`, confirm)
    expect(calls).toEqual([m.runId])
  })

  test('a throw of afterSplitAnswer is logged and the answer stands', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const m = await mrWorld({ afterSplitAnswer: async () => { throw new Error('boom') } })
      const res = await m.call('POST', `/runs/${m.runId}/split-answers`, confirm)
      expect(res.status).toBe(201)
      expect(m.f.runSplits.answers).toHaveLength(1)
      expect(log).toHaveBeenCalled()
    } finally {
      log.mockRestore()
    }
  })

  test('a confirm without the cash it showed is 400 invalid cashInLieuCents and stores nothing', async () => {
    const m = await mrWorld()
    const { cashInLieuCents: _cash, ...bare } = confirm
    expect(await m.call('POST', `/runs/${m.runId}/split-answers`, bare)).toEqual({ status: 400, body: { error: 'invalid cashInLieuCents' } })
    expect(m.f.runSplits.answers).toHaveLength(0)
  })

  test('afterSplitAnswer is not called for a refused answer', async () => {
    const calls: number[] = []
    const m = await mrWorld({ afterSplitAnswer: async (id) => { calls.push(id) } })
    await m.call('POST', `/runs/${m.runId}/split-answers`, { ...confirm, sharesBefore: 44 })
    expect(calls).toEqual([])
  })

  test('404 for a run of neither strategy', async () => {
    const m = await mrWorld()
    expect((await m.call('POST', '/runs/987654/split-answers', confirm)).status).toBe(404)
  })

  test('a count of 0 is the domain\'s to refuse: 422 for a run that held shares', async () => {
    const m = await mrWorld()
    const res = await m.call('POST', `/runs/${m.runId}/split-answers`, { ...confirm, kind: 'edited', sharesAfter: 0, cashInLieuCents: 0 })
    expect(res).toEqual({ status: 422, body: { error: 'invalid-split-answer' } })
    expect(m.f.runSplits.answers).toHaveLength(0)
  })

  test('400 on a bad shape', async () => {
    const m = await mrWorld()
    const bad: unknown[] = [
      undefined, [], { ...confirm, kind: 'maybe' }, { ...confirm, kind: undefined }, { ...confirm, effectiveOn: '12/08/2026' }, { ...confirm, effectiveOn: undefined },
      { ...confirm, sharesBefore: -1 }, { ...confirm, sharesBefore: 1.5 }, { ...confirm, sharesBefore: '45' }, { ...confirm, sharesBefore: undefined },
      { ...confirm, kind: 'edited' }, { ...confirm, kind: 'edited', sharesAfter: -1, cashInLieuCents: 0 }, { ...confirm, kind: 'edited', sharesAfter: 2.5, cashInLieuCents: 0 },
      { ...confirm, kind: 'edited', sharesAfter: 2, cashInLieuCents: -1 }, { ...confirm, kind: 'edited', sharesAfter: 2, cashInLieuCents: 1.5 }, { ...confirm, kind: 'auto' },
      { ...confirm, cashInLieuCents: -1 }, { ...confirm, cashInLieuCents: 1.5 }, { ...confirm, cashInLieuCents: '2500' }, { ...confirm, cashInLieuCents: undefined },
    ]
    for (const b of bad) {
      const res = await m.call('POST', `/runs/${m.runId}/split-answers`, b)
      expect([res.status, JSON.stringify(b)]).toEqual([400, JSON.stringify(b)])
    }
    expect(m.f.runSplits.answers).toHaveLength(0)
  })

  test('a confirm that sends the cash it showed is 201; another cash is 409 split-stale and stores nothing', async () => {
    const m = await mrWorld()
    const post = (body: unknown) => m.call('POST', `/runs/${m.runId}/split-answers`, body)
    expect(await post({ ...confirm, cashInLieuCents: 1200 })).toEqual({ status: 409, body: { error: 'split-stale' } })
    expect(m.f.runSplits.answers).toHaveLength(0)
    expect((await post({ ...confirm, cashInLieuCents: 2500 })).status).toBe(201)
    expect(m.f.runSplits.answers[0]).toMatchObject({ kind: 'confirmed', cashInLieuCents: 2500 })
  })

  test('409 split-stale, split-fills-after and split-not-held', async () => {
    const m = await mrWorld()
    const post = (body: unknown) => m.call('POST', `/runs/${m.runId}/split-answers`, body)
    expect(await post({ ...confirm, sharesBefore: 44 })).toEqual({ status: 409, body: { error: 'split-stale' } })
    expect(await post({ ...confirm, effectiveOn: '2026-12-09' })).toEqual({ status: 409, body: { error: 'split-not-held' } })
    await m.f.repos.fillRepo.insert({ runId: m.runId, bucketIdx: 3, side: 'buy', ticker: 'SOXL', shares: 1, price: 100_000n, fee: 0, filledOn: DAY, source: 'manual' })
    expect(await post(confirm)).toEqual({ status: 409, body: { error: 'split-fills-after', fillsAfter: [{ date: DAY, count: 1 }] } })
    expect(m.f.runSplits.answers).toHaveLength(0)
  })
})

describe('the three answers of the wire', () => {
  const sent = { kind: 'sent', same: false } as const
  function hooks() {
    const calls: number[] = []
    return { calls, splitHooks: { look: async () => {}, sendToday: async (runId: number) => { calls.push(runId); return sent } } }
  }

  test('POST answers with what became of today\'s orders, and sends them only for a run that goes on', async () => {
    const h = hooks()
    const m = await mrWorld({ splitHooks: h.splitHooks })
    const res = await m.call('POST', `/runs/${m.runId}/split-answers`, confirm)
    expect(res.status).toBe(201)
    expect(res.body.today).toEqual(sent)
    expect(h.calls).toEqual([m.runId])

    const own = hooks()
    const paused = await mrWorld({ splitHooks: own.splitHooks })
    await paused.f.repos.runRepo.updateStatus(paused.runId, 'paused')
    expect((await paused.call('POST', `/runs/${paused.runId}/split-answers`, confirm)).body.today).toEqual({ kind: 'none', why: 'inactive' })
    expect(own.calls).toEqual([])
  })

  test('with no hooks wired the answer says that nothing is sent from here', async () => {
    const m = await mrWorld()
    expect((await m.call('POST', `/runs/${m.runId}/split-answers`, confirm)).body.today).toEqual({ kind: 'none', why: 'off' })
  })

  test('a throw of sendToday is logged, answered as failed, and the answer stands', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const m = await mrWorld({ splitHooks: { look: async () => {}, sendToday: async () => { throw new Error('boom') } } })
      const res = await m.call('POST', `/runs/${m.runId}/split-answers`, confirm)
      expect(res.status).toBe(201)
      expect(res.body.today).toEqual({ kind: 'none', why: 'failed' })
      expect(m.f.runSplits.answers).toHaveLength(1)
    } finally {
      log.mockRestore()
    }
  })

  test('sharesAfter 0 is taken for a run that held none, with its ratio', async () => {
    const v = await vrWorld({}, 0)
    const res = await v.call('POST', `/runs/${v.runId}/split-answers`, {
      effectiveOn: DAY, kind: 'edited', sharesBefore: 0, sharesAfter: 0, numerator: 1, denominator: 10, cashInLieuCents: 0,
    })
    expect(res.status).toBe(201)
    expect(res.body.answer).toMatchObject({ sharesBefore: 0, sharesAfter: 0 })
  })

  test('the take-back of a used answer is 409 and the answer stays', async () => {
    const m = await mrWorld()
    const { body } = await m.call('POST', `/runs/${m.runId}/split-answers`, confirm)
    await m.f.repos.fillRepo.insert({ runId: m.runId, bucketIdx: 3, side: 'buy', ticker: 'SOXL', shares: 1, price: 100_000n, fee: 0, filledOn: '2026-12-09', source: 'manual' })
    expect(await m.call('DELETE', `/runs/${m.runId}/split-answers/${body.answer.id}`)).toEqual({ status: 409, body: { error: 'split-answer-used' } })
    expect(m.f.runSplits.answers).toHaveLength(1)
  })
})

describe('a rebuild after an answer', () => {
  test('POST /api/mr/runs/:id/recalc answers 409 split-stale when the history before the day no longer holds the answered shares, and writes nothing', async () => {
    const m = await mrWorld()
    await m.call('POST', `/runs/${m.runId}/split-answers`, confirm)
    const stored = () => JSON.stringify(m.f.states.get(m.runId), (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
    const answered = stored()
    const ledgerRows = m.f.ledger.length
    // a fill dated before the day that the answer never saw: the replay holds 46 shares where the answer says 45
    await m.f.repos.fillRepo.insert({ runId: m.runId, bucketIdx: 3, side: 'buy', ticker: 'SOXL', shares: 1, price: 1_000_000n, fee: 0, filledOn: '2026-11-05', source: 'manual' })
    expect(await m.call('POST', `/mr/runs/${m.runId}/recalc`)).toEqual({ status: 409, body: { error: 'split-stale' } })
    expect(stored()).toBe(answered)
    expect(m.f.ledger).toHaveLength(ledgerRows)
  })
})

describe('DELETE /api/runs/:id/split-answers/:answerId', () => {
  test('takes an answer back: 200 with the shares, the state is back and the run is held again', async () => {
    const m = await mrWorld()
    const before = JSON.stringify(m.f.states.get(m.runId), (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
    const { body } = await m.call('POST', `/runs/${m.runId}/split-answers`, confirm)
    const del = await m.call('DELETE', `/runs/${m.runId}/split-answers/${body.answer.id}`)
    expect(del).toEqual({ status: 200, body: { shares: 45 } })
    expect(JSON.stringify(m.f.states.get(m.runId), (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).toBe(before)
    expect((await m.call('GET', `/runs/${m.runId}/split`)).body.hold).not.toBeNull()
  })

  test('a VR answer on the same path', async () => {
    const v = await vrWorld()
    const { body } = await v.call('POST', `/runs/${v.runId}/split-answers`, confirm)
    expect(await v.call('DELETE', `/runs/${v.runId}/split-answers/${body.answer.id}`)).toEqual({ status: 200, body: { shares: 45 } })
    expect(v.f.runSplits.answers).toHaveLength(0)
  })

  test('a VR take-back sends the taken-back line', async () => {
    const v = await vrWorld()
    const { body } = await v.call('POST', `/runs/${v.runId}/split-answers`, confirm)
    v.f.sent.length = 0
    v.f.notifications.length = 0
    expect((await v.call('DELETE', `/runs/${v.runId}/split-answers/${body.answer.id}`)).status).toBe(200)
    const line = 'The split answer for SOXL was taken back. The ladder sent after it no longer applies, and the run is held again.'
    expect(v.f.sent).toEqual([{ chatId: '42', text: line }])
    expect(v.f.notifications.map((n) => n.text)).toEqual([line])
    const m = await mrWorld()
    const posted = await m.call('POST', `/runs/${m.runId}/split-answers`, confirm)
    m.f.sent.length = 0
    expect((await m.call('DELETE', `/runs/${m.runId}/split-answers/${posted.body.answer.id}`)).status).toBe(200)
    expect(m.f.sent).toEqual([])
  })

  test('409 split-answer-used after a fill booked after the answer', async () => {
    const m = await mrWorld()
    const { body } = await m.call('POST', `/runs/${m.runId}/split-answers`, confirm)
    await m.f.repos.fillRepo.insert({ runId: m.runId, bucketIdx: 3, side: 'buy', ticker: 'SOXL', shares: 1, price: 500_000n, fee: 0, filledOn: '2026-12-09', source: 'manual' })
    expect(await m.call('DELETE', `/runs/${m.runId}/split-answers/${body.answer.id}`)).toEqual({ status: 409, body: { error: 'split-answer-used' } })
    expect(m.f.runSplits.answers).toHaveLength(1)
  })

  test('404 for an unknown run, an unknown answer and a bad id', async () => {
    const m = await mrWorld()
    expect((await m.call('DELETE', '/runs/987654/split-answers/1')).status).toBe(404)
    expect((await m.call('DELETE', `/runs/${m.runId}/split-answers/77`)).status).toBe(404)
    expect((await m.call('DELETE', `/runs/${m.runId}/split-answers/x`)).status).toBe(404)
  })
})
