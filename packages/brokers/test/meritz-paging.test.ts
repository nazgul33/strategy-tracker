import { expect, test } from 'bun:test'
import { makeMeritzClient } from '../src/meritz/client'
import { ACCOUNT, fakeDeps, fixture, meritzFetch, type MeritzRoute } from './meritz-fetch'

const TOKEN: MeritzRoute = { match: '/oauth2/token', body: fixture('token') }
const PATH = '/accounts/v1/me/overseas/holdings'
const route = (body: unknown): MeritzRoute => ({ match: PATH, body })
const gets = (calls: { method: string }[]) => calls.filter((c) => c.method === 'GET')

test('follows 5762, as text or as a number, with the exact key, after the original query', async () => {
  const mf = meritzFetch([TOKEN, route(fixture('holdings-page1')), route(fixture('holdings-page2'))])
  const deps = fakeDeps({ fetch: mf.fetch })
  const pages = await makeMeritzClient(ACCOUNT, deps).pages(PATH, { crcy: 'USD' })
  expect(pages).toHaveLength(2)
  expect(gets(mf.calls)).toHaveLength(2)
  const searches = mf.calls.filter((c) => c.method === 'GET').map((c) => c.url.search)
  expect(searches).toEqual(['?crcy=USD', '?crcy=USD&tr_cont=1&tr_cont_key=K1%20%20%20%20%20%20'])
  expect(deps.lines.some((l) => l.includes(`GET ${PATH} page 1 rsp_cd 5762 rows 2`))).toBe(true)
  expect(deps.lines.some((l) => l.includes(`GET ${PATH} page 2 rsp_cd 5766 rows 1`))).toBe(true)

  const numeric = meritzFetch([TOKEN, route({ rsp_cd: 5762, tr_cont_key: 'K1', data: [] }), route({ rsp_cd: 5766, data: [] })])
  expect(await makeMeritzClient(ACCOUNT, fakeDeps({ fetch: numeric.fetch })).pages(PATH, {})).toHaveLength(2)
})

test('follows tr_cont 1 with a key on a 0000 answer', async () => {
  const mf = meritzFetch([TOKEN, route({ rsp_cd: '0000', tr_cont: '1', tr_cont_key: 'K2', data: [{ a: 1 }] }), route(fixture('holdings-page2'))])
  const pages = await makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })).pages(PATH, {})
  expect(pages).toHaveLength(2)
  expect(gets(mf.calls)).toHaveLength(2)
  expect(mf.calls.filter((c) => c.method === 'GET')[1]!.url.search).toBe('?tr_cont=1&tr_cont_key=K2')
})

test('one page ends the read: 5820, 5822 or 5766 even when tr_cont says more, and an answer that signals none', async () => {
  const more = (rsp_cd: string) => ({ rsp_cd, tr_cont: '1', tr_cont_key: 'K9', data: [] })
  for (const body of [more('5820'), more('5822'), more('5766'), { rsp_cd: '0000', tr_cont: '0', data: { x: 1 } }]) {
    const mf = meritzFetch([TOKEN, route(body)])
    const deps = fakeDeps({ fetch: mf.fetch })
    const pages = await makeMeritzClient(ACCOUNT, deps).pages(PATH, {})
    expect([body.rsp_cd, pages.length, gets(mf.calls).length]).toEqual([body.rsp_cd, 1, 1])
  }
})

test('a signal without a key stops and logs', async () => {
  for (const extra of [{}, { tr_cont_key: '      ' }]) {
    const mf = meritzFetch([TOKEN, route({ rsp_cd: '5762', ...extra })])
    const deps = fakeDeps({ fetch: mf.fetch })
    const pages = await makeMeritzClient(ACCOUNT, deps).pages(PATH, {})
    expect(pages).toHaveLength(1)
    expect(gets(mf.calls)).toHaveLength(1)
    expect(deps.lines).toContain('paging stopped: more signalled without a key')
  }
})

test('a repeated key is a parse error', async () => {
  const page = { rsp_cd: '5762', tr_cont: '1', tr_cont_key: 'K1', data: [] }
  const mf = meritzFetch([TOKEN, route(page), route(page)])
  const err = await makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })).pages(PATH, {}).then(() => null, (e: unknown) => e)
  expect(err).toMatchObject({ kind: 'parse', code: 'paging-repeat' })
  expect(gets(mf.calls)).toHaveLength(2)
})

test('the page cap: the 51st page is a parse error after 50 reads', async () => {
  const routes = [TOKEN]
  for (let i = 1; i <= 60; i++) routes.push(route({ rsp_cd: '5762', tr_cont: '1', tr_cont_key: `K${i}`, data: [] }))
  const mf = meritzFetch(routes)
  const err = await makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })).pages(PATH, {}).then(() => null, (e: unknown) => e)
  expect(err).toMatchObject({ kind: 'parse', code: 'paging-cap' })
  expect(gets(mf.calls)).toHaveLength(50)
})

test('a read that ends on its 50th page is not an error', async () => {
  const routes = [TOKEN]
  for (let i = 1; i < 50; i++) routes.push(route({ rsp_cd: '5762', tr_cont: '1', tr_cont_key: `K${i}`, data: [] }))
  routes.push(route({ rsp_cd: '5766', data: [] }))
  const mf = meritzFetch(routes)
  const pages = await makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })).pages(PATH, {})
  expect(pages).toHaveLength(50)
})
