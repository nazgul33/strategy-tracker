import { expect, test } from 'bun:test';
import { maskKey } from '../src/mask-key';

const K = 'sk-LEAKCHECK-7f3a9c2e'

test('the whole key and 8+ character stretches of it become four dots around its first and last 4; shorter runs and short keys are kept', () => {
  const cases: [text: string, key: string, masked: string][] = [
    [K, K, 'sk-L....9c2e'],
    [`Bearer:${K}, rejected`, K, 'Bearer:sk-L....9c2e, rejected'],
    [`xx${K}yy`, K, 'xxsk-L....9c2eyy'],
    [`${K} and ${K}`, K, 'sk-L....9c2e and sk-L....9c2e'],
    [K + K, K, 'sk-L....9c2esk-L....9c2e'],
    ['key sk-LEAKCHECK rejected', K, 'key sk-L.... rejected'],
    ['key ending CHECK-7f3a9c2e rejected', K, 'key ending ....9c2e rejected'],
    ['id AKCHECK-7f here', K, 'id .... here'],
    ['sk-LEAKCHECK-7f3a9c2', K, 'sk-L....9c2'],
    // touching masked stretches are one
    ['AKCHECK-7fEAKCHECK', K, '....'],
    // a 7-character run and the service's own masked form
    ['key ending 7f3a9c2 rejected', K, 'key ending 7f3a9c2 rejected'],
    ['masked sk-LEA*********9c2e', K, 'masked sk-LEA*********9c2e'],
    // a 9-character key has one middle character; 8 or fewer are never masked
    ['token abcdXefgh ok', 'abcdXefgh', 'token abcd....efgh ok'],
    ['token abcdefgh ok', 'abcdefgh', 'token abcdefgh ok'],
    ["model 'qwen2.5-vl:latest' not found", 'test', "model 'qwen2.5-vl:latest' not found"],
    ['anything', '', 'anything'],
    ['API key required', 'sk-no-key-required', 'API key ....ired'],
    // a run that aligns with the key at several positions is masked if any alignment is middle
    ['xx abababab yy', 'ab'.repeat(6), 'xx .... yy'],
  ]
  for (const [text, key, masked] of cases) expect([text, maskKey(text, key)]).toEqual([text, masked])
})
