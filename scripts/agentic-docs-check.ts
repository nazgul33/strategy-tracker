// The checker of the agent docs tree (`docs/agentic_dev/`), run by `scripts/agentic-docs.test.ts`.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, posix } from 'node:path'

export const INDEX_MAX_BYTES = 8192
export const TOPIC_MAX_BYTES = 25600
export const AGENTS_MAX_BYTES = 32768

const DOCS = 'docs/agentic_dev'
const ROOT_INDEX = `${DOCS}/README.md`
const AGENTS = 'AGENTS.md'

const PATH_RE = /^(apps|packages|scripts|docs|resources)\/[^\s]*$/
const SPAN_RE = /`([^`\n]+)`/g
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/
const CODE_LINE_RE = /^\s*- Code: /
const CODE_PART_RE = /`([^`\n]+)`|[()]/g
const LINK_RE = /\[[^\]\n]*\]\(([^)\s]+)(?:\s+"[^"\n]*")?\)/g
const WEB_LINK_RE = /^(https?|mailto):/i
const HEADING_RE = /^#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/
const FORBIDDEN_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\u0400-\u04FF]/g
const GLOB_CHARS_RE = /[*?{]/
const PLACEHOLDER_RE = /^<[^<>]+>$/
const WORD_CHAR_RE = /[A-Za-z0-9_$]/
const NAME_RE = /^[^\s/]+\.(ts|tsx|sql|json|md|sh)$/
const NAME_ROOTS = ['apps', 'packages', 'scripts', 'docs', 'resources', 'prod_helpers']
const UNCHECKED_SECTION_RE = /^## +(Removed or legacy|Dropped tokens)[ \t]*$/

/** Backticked spans that name a repo-root path, in order, fenced blocks included. */
export function pathTokens(md: string): string[] {
  return [...md.matchAll(SPAN_RE)].map((m) => m[1]).filter((s) => PATH_RE.test(s))
}

/** Backticked bare file names (no `/`, a `.ts`, `.tsx`, `.sql`, `.json`, `.md` or `.sh` ending), in order, except inside a `## Removed or legacy` or `## Dropped tokens` section. */
export function nameTokens(md: string): string[] {
  let unchecked = false
  const out: string[] = []
  for (const { text, fenced } of markLines(md)) {
    if (!fenced && text.startsWith('## ')) unchecked = UNCHECKED_SECTION_RE.test(text)
    if (!unchecked) for (const m of text.matchAll(SPAN_RE)) if (NAME_RE.test(m[1])) out.push(m[1])
  }
  return out
}

/** Each path of each `- Code:` line, with the backticked spans inside the parentheses that follow it. */
export function codeLines(md: string): { path: string; symbols: string[] }[] {
  return codeSpans(md).filter((c) => PATH_RE.test(c.path))
}

/** Every backticked span outside the parentheses of each `- Code:` line, repo-root path or not, with its symbols. */
function codeSpans(md: string): { path: string; symbols: string[] }[] {
  const out: { path: string; symbols: string[] }[] = []
  for (const line of md.split('\n')) {
    if (!CODE_LINE_RE.test(line)) continue
    let depth = 0
    let current: { path: string; symbols: string[] } | null = null
    for (const m of line.matchAll(CODE_PART_RE)) {
      if (m[0] === '(') depth++
      else if (m[0] === ')') depth = Math.max(0, depth - 1)
      else if (depth > 0) current?.symbols.push(m[1])
      else out.push((current = { path: m[1], symbols: [] }))
    }
  }
  return out
}

/** Each line, and whether it is part of a fenced block (its fences included). */
function markLines(md: string): { text: string; fenced: boolean }[] {
  let open: string | null = null
  return md.split('\n').map((text) => {
    const fence = FENCE_RE.exec(text)?.[1]
    if (fence !== undefined && (open === null || (fence[0] === open[0] && fence.length >= open.length))) {
      open = open === null ? fence : null
      return { text, fenced: true }
    }
    return { text, fenced: open !== null }
  })
}

/** Targets of `[text](target)` outside fenced blocks and code spans, web and mail links left out. */
export function linkTargets(md: string): string[] {
  return markLines(md)
    .filter((l) => !l.fenced)
    .flatMap((l) => [...l.text.replace(SPAN_RE, '').matchAll(LINK_RE)].map((m) => m[1]))
    .filter((t) => !WEB_LINK_RE.test(t))
}

/** A heading's anchor as GitHub makes it. */
export function slug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/`/g, '')
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/ /g, '-')
}

/** The anchors of the headings outside fenced blocks; a repeated one gets `-1`, `-2`, ... as on GitHub. */
export function headingSlugs(md: string): Set<string> {
  const seen = new Map<string, number>()
  const out = new Set<string>()
  for (const l of markLines(md)) {
    const m = l.fenced ? null : HEADING_RE.exec(l.text)
    if (m === null) continue
    const s = slug(m[1].trim())
    const n = seen.get(s) ?? 0
    seen.set(s, n + 1)
    out.add(n === 0 ? s : `${s}-${n}`)
  }
  return out
}

/** The distinct Hanzi and Cyrillic characters of a text, in order of first occurrence. */
export function forbiddenChars(text: string): string[] {
  return [...new Set(text.match(FORBIDDEN_RE) ?? [])]
}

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

interface Repo {
  glob(pattern: string): string[]
  exists(token: string): boolean
  existsAny(path: string): boolean
  filesOf(token: string): string[]
  hasName(name: string): boolean
  read(path: string): string
  bytes(path: string): number
}

/** The base names of the files at the repo root and under `NAME_ROOTS`, `node_modules` and dot folders left out. */
function baseNames(root: string): Set<string> {
  const out = new Set<string>()
  const walk = (dir: string, deep: boolean): void => {
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (!e.isDirectory()) out.add(e.name)
      else if (deep && e.name !== 'node_modules' && !e.name.startsWith('.')) walk(join(dir, e.name), true)
    }
  }
  walk('.', false)
  for (const dir of NAME_ROOTS) if (existsSync(join(root, dir))) walk(dir, true)
  return out
}

/** File access under `root`, with globs, reads and base names cached for one check. */
function makeRepo(root: string): Repo {
  const globs = new Map<string, string[]>()
  const reads = new Map<string, Buffer>()
  let names: Set<string> | null = null
  const glob = (pattern: string, onlyFiles = true): string[] => {
    const key = `${onlyFiles}:${pattern}`
    let hit = globs.get(key)
    if (hit === undefined) globs.set(key, (hit = [...new Bun.Glob(pattern).scanSync({ cwd: root, onlyFiles })]))
    return hit
  }
  const raw = (path: string): Buffer => {
    let hit = reads.get(path)
    if (hit === undefined) reads.set(path, (hit = readFileSync(join(root, path))))
    return hit
  }
  const isDir = (path: string): boolean => existsSync(join(root, path)) && statSync(join(root, path)).isDirectory()
  return {
    glob: (pattern) => glob(pattern),
    // A glob may name directories (`packages/*/test`); its symbols are still looked for in the files it matches.
    exists: (token) =>
      GLOB_CHARS_RE.test(token) ? glob(token, false).length > 0 : token.endsWith('/') ? isDir(token) : existsSync(join(root, token)),
    existsAny: (path) => existsSync(join(root, path)),
    filesOf: (token) => {
      if (GLOB_CHARS_RE.test(token)) return glob(token)
      if (!isDir(token)) return [token]
      return glob(`${token.replace(/\/+$/, '')}/**/*`).filter((f) => !f.split('/').includes('node_modules'))
    },
    hasName: (name) => {
      names ??= baseNames(root)
      if (!GLOB_CHARS_RE.test(name)) return names.has(name)
      const pattern = new Bun.Glob(name)
      return [...names].some((n) => pattern.match(n))
    },
    read: (path) => raw(path).toString('utf8'),
    bytes: (path) => raw(path).length,
  }
}
