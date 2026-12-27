import { expect, test } from 'bun:test';
import { extractFills } from '@st/ingest';

const CFG = { baseUrl: 'http://x', apiKey: 'k', model: 'm', maxTokens: 100 };

function failWith(status: number, body: string | (() => Promise<string>)): typeof fetch {
  const res: Record<string, unknown> = { ok: false, status };
  res.text = typeof body === 'string' ? async () => body : body;
  return (async () => res) as unknown as typeof fetch;
}

async function detailOf(fetchImpl: typeof fetch, cfg = CFG) {
  const r = await extractFills([{ base64: 'AAA', mime: 'image/png' }], cfg, fetchImpl);
  return r.ok ? null : [r.reason, r.detail];
}

test('the detail of a refusal is the error the body states, else the body on one line, else the status alone', async () => {
  const validation = '{"detail":[{"loc":["body","model"],"msg":"field required"}]}'
  const cases: [status: number, body: string | (() => Promise<string>), detail: string][] = [
    [404, JSON.stringify({ error: { message: "The model 'x' is not loaded; currently serving 'y'", type: 'invalid_request_error' } }), "http 404: The model 'x' is not loaded; currently serving 'y'"],
    [404, '{"error":"model not found"}', 'http 404: model not found'],
    [401, '{"message":"Unauthorized"}', 'http 401: Unauthorized'],
    [404, '{"detail":"Not Found"}', 'http 404: Not Found'],
    [422, validation, `http 422: ${validation}`],
    [404, '{"code":"E1"}', 'http 404: {"code":"E1"}'],
    [404, '{"error":{"message":"Model not found. "}}', 'http 404: Model not found.'],
    [502, '<html>\n  <body>\n\t<h1>502 Bad Gateway</h1>\n  </body>\n</html>\n', 'http 502: <html> <body> <h1>502 Bad Gateway</h1> </body> </html>'],
    [500, '  \n\t ', 'http 500'],
    [503, async () => { throw new Error('stream broke') }, 'http 503'],
  ]
  for (const [status, body, detail] of cases) expect(await detailOf(failWith(status, body))).toEqual(['http', detail])
})
test('cap: 200 code points kept whole, 201 cut to 199 plus an ellipsis', async () => {
  expect(await detailOf(failWith(400, 'a'.repeat(200)))).toEqual(['http', `http 400: ${'a'.repeat(200)}`])
  expect(await detailOf(failWith(400, 'a'.repeat(201)))).toEqual(['http', `http 400: ${'a'.repeat(199)}…`])
  // the cap applies after collapsing: 266 raw characters, 200 after
  const spaced = Array(67).fill('ab').join('\n\n')
  expect(await detailOf(failWith(400, spaced))).toEqual(['http', `http 400: ${Array(67).fill('ab').join(' ')}`])
})
test('the body is read only on a non-OK answer', async () => {
  let textCalls = 0
  const ok = (async () => ({ ok: true, status: 200, text: async () => { textCalls++; return '' }, json: async () => ({ choices: [{ message: { content: '{"fills":[]}' } }] }) })) as unknown as typeof fetch
  expect(await detailOf(ok)).toEqual(['empty', 'no valid fills'])
  expect(textCalls).toBe(0)
})
const throwing = (message: string) => (async () => { throw new Error(message) }) as unknown as typeof fetch
test('a thrown message is kept, collapsed and capped like a body; one of only white space reads as network error', async () => {
  const cases: [message: string, detail: string][] = [
    ['connect ECONNREFUSED 127.0.0.1:1234', 'connect ECONNREFUSED 127.0.0.1:1234'],
    ['socket hang up.', 'socket hang up.'],
    ['a\n\n  b', 'a b'],
    ['a'.repeat(201), `${'a'.repeat(199)}…`],
    [' \n ', 'network error'],
  ]
  for (const [message, detail] of cases) expect(await detailOf(throwing(message))).toEqual(['http', detail])
})
const KEY = 'sk-LEAKCHECK-7f3a9c2e'
test('the whole key and 8+ character runs of it are masked; masked forms and short runs are kept', async () => {
  const cfg = { ...CFG, apiKey: KEY }
  const masked = JSON.stringify({ error: { message: 'Incorrect API key provided: sk-LEA*********9c2e. You can find your API key at https://x.' } })
  expect(await detailOf(failWith(401, masked), cfg)).toEqual(['http', 'http 401: Incorrect API key provided: sk-LEA*********9c2e. You can find your API key at https://x.'])
  expect(await detailOf(failWith(401, `bad key ${KEY}`), cfg)).toEqual(['http', 'http 401: bad key sk-L....9c2e'])
  expect(await detailOf(failWith(401, 'key ending CHECK-7f3a9c2e rejected'), cfg)).toEqual(['http', 'http 401: key ending ....9c2e rejected'])
  expect(await detailOf(failWith(401, 'key ending 7f3a9c2 rejected'), cfg)).toEqual(['http', 'http 401: key ending 7f3a9c2 rejected'])
  const thrown = (async () => { throw new Error(`refused for Bearer ${KEY}`) }) as unknown as typeof fetch
  expect(await detailOf(thrown, cfg)).toEqual(['http', 'refused for Bearer sk-L....9c2e'])
})
test('the key is masked before the cap', async () => {
  expect(await detailOf(failWith(401, `${'a'.repeat(180)} ${KEY}`), { ...CFG, apiKey: KEY }))
    .toEqual(['http', `http 401: ${'a'.repeat(180)} sk-L....9c2e`])
})
test('a 200 answer that states an error is a refused request with that error, the key masked', async () => {
  const stated = (message: string) => (async () => ({ ok: true, status: 200, json: async () => ({ error: { message, code: 429 } }) })) as unknown as typeof fetch
  expect(await detailOf(stated('Rate limit exceeded'))).toEqual(['http', 'http 200: Rate limit exceeded'])
  expect(await detailOf(stated(`bad key ${KEY} here`), { ...CFG, apiKey: KEY })).toEqual(['http', 'http 200: bad key sk-L....9c2e here'])
})
test('masking is linear: a long repetition of a key prefix, and a key whose windows repeat', async () => {
  const started = performance.now()
  expect(await detailOf(failWith(401, 'sk-LEAKCHECK'.repeat(40_000)), { ...CFG, apiKey: KEY }))
    .toEqual(['http', `http 401: ${'sk-L....'.repeat(24)}sk-L...…`])
  expect(await detailOf(failWith(401, 'ab'.repeat(250_000)), { ...CFG, apiKey: 'ab'.repeat(32) })).toEqual(['http', 'http 401: ....'])
  expect(performance.now() - started).toBeLessThan(2000)
})
