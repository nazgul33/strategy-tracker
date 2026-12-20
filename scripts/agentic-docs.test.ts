import { describe, test, expect, afterAll } from 'bun:test'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathTokens, codeLines, linkTargets, slug, forbiddenChars, checkDocs, TOPIC_MAX_BYTES } from './agentic-docs-check'
import { headingSlugs, INDEX_MAX_BYTES, AGENTS_MAX_BYTES } from './agentic-docs-check'

const ROOT = join(import.meta.dir, '..')
const IB = 'docs/agentic_dev/strategies/ib'

const roots: string[] = []
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'agentic-docs-'))
  roots.push(root)
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true })
    writeFileSync(join(root, p), body)
  }
  return root
}

const CLEAN = {
  'apps/x.ts': 'export function f() {}\n',
  'docs/agentic_dev/README.md': '[ib](strategies/ib/README.md)\n',
  [`${IB}/README.md`]: '[a](a.md)\n',
  [`${IB}/a.md`]: '# IB: A\n## Rule one\nText.\n- Code: `apps/x.ts` (`f`)\n',
}

describe('parsers', () => {
  test('pathTokens keeps repo-root paths only', () => {
    expect(pathTokens('`apps/a.ts`, `packages/b/`, `domain/ib/x.ts`, `/api/ib`, `ib-cycle-ends`')).toEqual(['apps/a.ts', 'packages/b/'])
  })
  test('codeLines reads each path with its symbols', () => {
    expect(codeLines('- Code: `apps/a.ts` (`f`, `repo.g`), `apps/b.ts`\n- Tests: `apps/t.test.ts`')).toEqual([
      { path: 'apps/a.ts', symbols: ['f', 'repo.g'] },
      { path: 'apps/b.ts', symbols: [] },
    ])
  })
  test('linkTargets skips web links', () => {
    expect(linkTargets('[a](b.md#c) [d](https://x.y) [e](#f)')).toEqual(['b.md#c', '#f'])
  })
  test('slug follows GitHub', () => {
    expect(slug('A day the app cannot judge is flagged')).toBe('a-day-the-app-cannot-judge-is-flagged')
    expect(slug('`ib-cycle-ends`: the 409')).toBe('ib-cycle-ends-the-409')
    expect(slug('Books, T and replay')).toBe('books-t-and-replay')
  })
  test('forbiddenChars finds Hanzi and Cyrillic, not Hangul', () => {
    expect(forbiddenChars('abc \uD55C\uAD6D')).toEqual([])
    expect(forbiddenChars('x \u4E2D y')).toEqual(['\u4E2D'])
    expect(forbiddenChars('\u0414\u0430')).toEqual(['\u0414', '\u0430'])
  })
})

describe('checkDocs', () => {
  test('a clean tree has no problems', () => {
    expect(checkDocs(tree(CLEAN), { agents: false })).toEqual([])
  })
  test('a topic missing from its index', () => {
    expect(checkDocs(tree({ ...CLEAN, [`${IB}/b.md`]: '# IB: B\n' }), { agents: false }))
      .toEqual([`${IB}/b.md: not linked from ${IB}/README.md`])
  })
  test('a missing path and a missing symbol', () => {
    const t = tree({ ...CLEAN, [`${IB}/a.md`]: '# IB: A\n- Code: `apps/y.ts` (`f`), `apps/x.ts` (`g`)\n' })
    expect(checkDocs(t, { agents: false })).toEqual([
      `${IB}/a.md: missing path apps/y.ts`,
      `${IB}/a.md: symbol g not found in apps/x.ts`,
    ])
  })
  test('a broken link and a broken anchor', () => {
    const t = tree({ ...CLEAN, [`${IB}/README.md`]: '[a](a.md#nope) [z](z.md)\n' })
    expect(checkDocs(t, { agents: false })).toEqual([
      `${IB}/README.md: broken anchor a.md#nope`,
      `${IB}/README.md: broken link z.md`,
    ])
  })
  test('a topic over its cap', () => {
    const t = tree({ ...CLEAN, [`${IB}/a.md`]: '# IB: A\n' + 'x'.repeat(TOPIC_MAX_BYTES) })
    expect(checkDocs(t, { agents: false })).toEqual([`${IB}/a.md: ${TOPIC_MAX_BYTES + 8} bytes, over ${TOPIC_MAX_BYTES}`])
  })
  test('agents mode wants AGENTS.md to link every index', () => {
    const t = tree({ ...CLEAN, 'AGENTS.md': '[root](docs/agentic_dev/README.md)\n' })
    expect(checkDocs(t, { agents: true })).toEqual([`AGENTS.md: not linked to ${IB}/README.md`])
  })
  test('the real tree has no problems', () => {
    expect(checkDocs(ROOT, { agents: true })).toEqual([])
  })
})

describe('more rules', () => {
  test('pathTokens reads fenced blocks too', () => {
    expect(pathTokens('```\n- Code: `apps/a.ts` (`f`)\n```\n')).toEqual(['apps/a.ts'])
  })
  test('headingSlugs skips fenced blocks and numbers repeated headings', () => {
    expect([...headingSlugs('# A\n```\n# B\n```\n## A\n')]).toEqual(['a', 'a-1'])
  })
  test('linkTargets skips links written as code', () => {
    expect(linkTargets('`[a](x.md)`\n```\n[b](y.md)\n```\n[c](z.md)\n')).toEqual(['z.md'])
  })
  test('a glob must match a path and a token ending in / must be a directory', () => {
    const t = tree({ ...CLEAN, [`${IB}/a.md`]: '# IB: A\n`apps/*.ts` `apps/{x,y}.ts` `apps/` `apps/*.js` `apps/x.ts/`\n' })
    expect(checkDocs(t, { agents: false })).toEqual([
      `${IB}/a.md: missing path apps/*.js`,
      `${IB}/a.md: missing path apps/x.ts/`,
    ])
  })
  test('a glob that names directories exists', () => {
    const t = tree({ ...CLEAN, 'packages/p/test/t.ts': '', [`${IB}/a.md`]: '# IB: A\n`packages/*` `packages/*/test`\n' })
    expect(checkDocs(t, { agents: false })).toEqual([])
  })
  test('a symbol is cut at its first ( and its last ., and a glob path searches every file it matches', () => {
    const t = tree({ ...CLEAN, 'apps/z.ts': 'export const repo = { hold() {} }\n', [`${IB}/a.md`]: '# IB: A\n- Code: `apps/x.ts` (`m.f(a, b)`), `apps/*.ts` (`repo.tickers.hold`, `nope`)\n' })
    expect(checkDocs(t, { agents: false })).toEqual([`${IB}/a.md: symbol nope not found in apps/*.ts`])
  })
  test('a Code path that is not repo-root is reported, a <placeholder> is not', () => {
    const t = tree({ ...CLEAN, [`${IB}/a.md`]: '# IB: A\n- Code: `domain/ib/x.ts` (`f`), `apps/x.ts` (`f`), `x.ts`\n- Code: `<path>` (`<symbol>`)\n' })
    expect(checkDocs(t, { agents: false })).toEqual([
      `${IB}/a.md: Code path not repo-root domain/ib/x.ts`,
      `${IB}/a.md: Code path not repo-root x.ts`,
    ])
  })
  test('a symbol ending in .* is checked by its prefix', () => {
    const t = tree({ ...CLEAN, 'apps/cat.json': '{ "ib.fetchRef.stored": "x" }\n', [`${IB}/a.md`]: '# IB: A\n- Code: `apps/cat.json` (`ib.fetchRef.*`, `ib.other.*`)\n' })
    expect(checkDocs(t, { agents: false })).toEqual([`${IB}/a.md: symbol ib.other.* not found in apps/cat.json`])
  })
  test('a symbol with no word character is refused', () => {
    const t = tree({ ...CLEAN, [`${IB}/a.md`]: '# IB: A\n- Code: `apps/x.ts` (`*`, `.*`, `f.`, `--`, `f`)\n' })
    expect(checkDocs(t, { agents: false })).toEqual([
      `${IB}/a.md: bad symbol *`,
      `${IB}/a.md: bad symbol .*`,
      `${IB}/a.md: bad symbol f.`,
      `${IB}/a.md: bad symbol --`,
    ])
  })
  test('a same-file anchor, an index over its cap and forbidden characters', () => {
    const t = tree({
      ...CLEAN,
      [`${IB}/README.md`]: '[a](a.md#rule-one) [b](#nope) \u4E2D\u0414\u4E2D\n' + 'x'.repeat(INDEX_MAX_BYTES),
    })
    expect(checkDocs(t, { agents: false })).toEqual([
      `${IB}/README.md: broken anchor #nope`,
      `${IB}/README.md: ${INDEX_MAX_BYTES + 39} bytes, over ${INDEX_MAX_BYTES}`,
      `${IB}/README.md: forbidden characters \u4E2D \u0414`,
    ])
  })
  test('a hyphen is part of a symbol: ib-cycle is not found in a file that has only ib-cycle-ends', () => {
    const t = tree({ ...CLEAN, 'apps/e.ts': "throw new Error('ib-cycle-ends')\n", [`${IB}/a.md`]: '# IB: A\n- Code: `apps/e.ts` (`ib-cycle`, `ib-cycle-ends`)\n' })
    expect(checkDocs(t, { agents: false })).toEqual([`${IB}/a.md: symbol ib-cycle not found in apps/e.ts`])
  })
  test('a bare file name, or a glob of one, must name a file of the repo, outside node_modules', () => {
    const t = tree({
      ...CLEAN,
      'package.json': '{}\n',
      'prod_helpers/run.sh': '',
      'other/elsewhere.ts': '',
      'apps/node_modules/lib.ts': '',
      [`${IB}/a.md`]: '# IB: A\n`x.ts` `a.md` `package.json` `run.sh` `*.ts` `nope.ts` `elsewhere.ts` `lib.ts` `fake-*.ts` `bun test x.ts`\n',
    })
    expect(checkDocs(t, { agents: false })).toEqual([
      `${IB}/a.md: unknown file name nope.ts`,
      `${IB}/a.md: unknown file name elsewhere.ts`,
      `${IB}/a.md: unknown file name lib.ts`,
      `${IB}/a.md: unknown file name fake-*.ts`,
    ])
  })
  test('a bare file name under "Removed or legacy" is not checked, up to the next ## section', () => {
    const body = '# IB: A\n## Removed or legacy\n- `gone.ts`\n### Detail\n`gone.sql`\n## Dropped tokens\n`dropped.md`\n## Known limits\n`back.json`\n'
    const t = tree({ ...CLEAN, [`${IB}/a.md`]: body })
    expect(checkDocs(t, { agents: false })).toEqual([`${IB}/a.md: unknown file name dropped.md`, `${IB}/a.md: unknown file name back.json`])
  })
  test('a folder index missing from the root index', () => {
    const t = tree({ ...CLEAN, 'docs/agentic_dev/shared/README.md': '[t](t.md)\n', 'docs/agentic_dev/shared/t.md': '# Shared: T\n' })
    expect(checkDocs(t, { agents: false })).toEqual(['docs/agentic_dev/shared/README.md: not linked from docs/agentic_dev/README.md'])
  })
  test('a link starting with / resolves from the repo root', () => {
    const t = tree({ ...CLEAN, [`${IB}/README.md`]: `[a](/${IB}/a.md#rule-one) [x](/apps/x.ts) [z](/apps/z.ts) [n](/${IB}/a.md#nope)\n` })
    expect(checkDocs(t, { agents: false })).toEqual([
      `${IB}/README.md: broken link /apps/z.ts`,
      `${IB}/README.md: broken anchor /${IB}/a.md#nope`,
    ])
  })
  test('agents mode checks AGENTS.md paths, links and size', () => {
    const links = '[root](docs/agentic_dev/README.md) [ib](docs/agentic_dev/strategies/ib/README.md) [bad](nope.md)'
    const t = tree({ ...CLEAN, 'AGENTS.md': `${links} \`apps/nope.ts\`\n` + 'x'.repeat(AGENTS_MAX_BYTES) })
    expect(checkDocs(t, { agents: true })).toEqual([
      'AGENTS.md: missing path apps/nope.ts',
      'AGENTS.md: broken link nope.md',
      `AGENTS.md: ${AGENTS_MAX_BYTES + 112} bytes, over ${AGENTS_MAX_BYTES}`,
    ])
  })
})
