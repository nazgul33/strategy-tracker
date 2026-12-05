import { test, expect } from 'bun:test'
import { unitsOf, backticked, droppedTokens, missingTokens } from './agentic-docs-coverage'

const SAMPLE = [
  '# x', '', '## Important Directive for Agents.', '- one', '- two', '',
  '## Project overview', '', 'First sentence. Second `a.ts` sentence.', '',
  '## Repo map', '', '```', 'line one', '', '  line two', '```', '',
  '## Commands', '', '- `bun test`', '',
  '## Test matrix', '', 'table', '',
  '## Calendar data maintenance', '', 'text', '',
  '## Conventions', '', '- c one `x`', '- c two',
].join('\n')

test('unitsOf numbers every unit per section letter', () => {
  const units = unitsOf(SAMPLE)
  expect(units.map((u) => u.id)).toEqual(['D-01', 'D-02', 'O-01', 'O-02', 'R-01', 'R-02', 'K-01', 'T-01', 'M-01', 'C-01', 'C-02'])
  expect(units[3].text).toBe('Second `a.ts` sentence.')
  expect(units[5].text).toBe('  line two')
})
test('backticked spans', () => {
  expect(backticked('a `x` b `y`')).toEqual(['x', 'y'])
})
test('droppedTokens reads only its own section', () => {
  expect(droppedTokens('## Dropped tokens\n- `#7` caption example\n- `foo` gone\n## Next\n- `bar` x')).toEqual(new Set(['#7', 'foo']))
})
test('missingTokens skips what the corpus holds and what was dropped', () => {
  expect(missingTokens({ id: 'C-01', section: 'Conventions', text: '- a `x` `y` `z` `y`' }, 'has x', new Set(['z']))).toEqual(['y'])
})
