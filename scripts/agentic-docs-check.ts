// The checker of the agent docs tree (`docs/agentic_dev/`), run by `scripts/agentic-docs.test.ts`.
import { existsSync } from 'node:fs'
import { join, posix } from 'node:path'
import { codeLines, codeSpans, linkTargets, headingSlugs, forbiddenChars, nameTokens, pathTokens, PATH_RE } from './agentic-docs-md'
import { makeRepo, type Repo } from './agentic-docs-repo'

export { codeLines, forbiddenChars, headingSlugs, linkTargets, nameTokens, pathTokens, slug } from './agentic-docs-md'

export const INDEX_MAX_BYTES = 8192
export const TOPIC_MAX_BYTES = 25600
export const AGENTS_MAX_BYTES = 32768

const DOCS = 'docs/agentic_dev'
const ROOT_INDEX = `${DOCS}/README.md`
const AGENTS = 'AGENTS.md'

const PLACEHOLDER_RE = /^<[^<>]+>$/
const WORD_CHAR_RE = /[A-Za-z0-9_$]/

const RULE = { path: 1, symbol: 2, linked: 3, link: 4, size: 5, chars: 6 } as const

interface Problem { file: string; rule: number; message: string }

/** Every problem of the tree under `root`, each `<repo-relative file>: <message>`, sorted by file and then by rule. */
export function checkDocs(root: string, opts: { agents: boolean }): string[] {
  const repo = makeRepo(root)
  const docs = repo.glob(`${DOCS}/**/*.md`).sort()
  const problems: Problem[] = []
  const add = (file: string, rule: number, message: string): void => void problems.push({ file, rule, message })
  for (const file of opts.agents ? [AGENTS, ...docs] : docs) {
    if (!existsSync(join(root, file))) {
      add(file, RULE.path, `missing path ${file}`)
      continue
    }
    checkFile(repo, file, add)
  }
  checkLinked(repo, docs, opts.agents, add)
  const sorted = problems
    .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.rule - b.rule))
    .map((p) => `${p.file}: ${p.message}`)
  return [...new Set(sorted)]
}

type Add = (file: string, rule: number, message: string) => void

/** Rules 1, 2, 4, 5 and 6 for one file. */
function checkFile(repo: Repo, file: string, add: Add): void {
  const bytes = repo.bytes(file)
  const md = repo.read(file)
  for (const token of pathTokens(md)) if (!repo.exists(token)) add(file, RULE.path, `missing path ${token}`)
  for (const token of nameTokens(md)) if (!repo.hasName(token)) add(file, RULE.path, `unknown file name ${token}`)
  for (const { path } of codeSpans(md)) {
    if (!PATH_RE.test(path) && !PLACEHOLDER_RE.test(path)) add(file, RULE.path, `Code path not repo-root ${path}`)
  }
  for (const { path, symbols } of codeLines(md)) {
    if (!repo.exists(path)) continue
    const bodies = repo.filesOf(path).map((f) => repo.read(f))
    for (const symbol of symbols) {
      const word = symbolWord(symbol)
      if (!WORD_CHAR_RE.test(word)) add(file, RULE.symbol, `bad symbol ${symbol}`)
      else if (!bodies.some((b) => hasWord(b, word))) add(file, RULE.symbol, `symbol ${symbol} not found in ${path}`)
    }
  }
  for (const target of linkTargets(md)) {
    const { filePart, anchor } = splitTarget(target)
    const dest = filePart === '' ? file : resolveLink(file, filePart)
    if (!repo.existsAny(dest)) add(file, RULE.link, `broken link ${target}`)
    else if (anchor !== null && dest.endsWith('.md') && !headingSlugs(repo.read(dest)).has(anchor)) add(file, RULE.link, `broken anchor ${target}`)
  }
  const cap = file === AGENTS ? AGENTS_MAX_BYTES : posix.basename(file) === 'README.md' ? INDEX_MAX_BYTES : TOPIC_MAX_BYTES
  if (bytes > cap) add(file, RULE.size, `${bytes} bytes, over ${cap}`)
  const chars = forbiddenChars(md)
  if (chars.length > 0) add(file, RULE.chars, `forbidden characters ${chars.join(' ')}`)
}

/** Rule 3: each topic is linked from its folder's index, each folder index from the root index, and in agents mode every index from `AGENTS.md`. */
function checkLinked(repo: Repo, docs: string[], agents: boolean, add: Add): void {
  const linked = (from: string): Set<string> =>
    new Set(
      repo.existsAny(from)
        ? linkTargets(repo.read(from))
            .map((t) => splitTarget(t).filePart)
            .filter((p) => p !== '')
            .map((p) => resolveLink(from, p))
        : [],
    )
  const isIndex = (doc: string): boolean => posix.basename(doc) === 'README.md'
  for (const doc of docs) {
    if (doc === ROOT_INDEX) continue
    const index = isIndex(doc) ? ROOT_INDEX : posix.join(posix.dirname(doc), 'README.md')
    if (!linked(index).has(doc)) add(doc, RULE.linked, `not linked from ${index}`)
  }
  if (!agents) return
  const fromAgents = linked(AGENTS)
  for (const index of [ROOT_INDEX, ...docs.filter((d) => isIndex(d) && d !== ROOT_INDEX)]) {
    if (!fromAgents.has(index)) add(AGENTS, RULE.linked, `not linked to ${index}`)
  }
}

/** The word a `Code:` symbol is looked for as: cut at its first `(`, a trailing `.*` (a catalog family) taken off, then cut at its last `.`. */
function symbolWord(symbol: string): string {
  const head = symbol.split('(')[0].replace(/\.\*$/, '')
  return head.slice(head.lastIndexOf('.') + 1)
}

/** Whether `word` occurs in `body` as a whole word; `-` counts as part of a word, so `ib-cycle` is not found in `ib-cycle-ends`. */
function hasWord(body: string, word: string): boolean {
  return new RegExp(`(?<![\\w$-])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$-])`).test(body)
}

function splitTarget(target: string): { filePart: string; anchor: string | null } {
  const hash = target.indexOf('#')
  if (hash < 0) return { filePart: decode(target), anchor: null }
  return { filePart: decode(target.slice(0, hash)), anchor: decode(target.slice(hash + 1)) }
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** A link's file part as a repo-relative path: relative to the linking file, or to the repo root when it starts with `/`. */
function resolveLink(from: string, filePart: string): string {
  return filePart.startsWith('/') ? posix.normalize(filePart.slice(1)) : posix.join(posix.dirname(from), filePart)
}
