// The markdown reading of the agent docs checker: what a doc names (paths, file names, `Code:` symbols, links, anchors, forbidden characters).

export const PATH_RE = /^(apps|packages|scripts|docs|resources)\/[^\s]*$/
const SPAN_RE = /`([^`\n]+)`/g
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/
const CODE_LINE_RE = /^\s*- Code: /
const CODE_PART_RE = /`([^`\n]+)`|[()]/g
const LINK_RE = /\[[^\]\n]*\]\(([^)\s]+)(?:\s+"[^"\n]*")?\)/g
const WEB_LINK_RE = /^(https?|mailto):/i
const HEADING_RE = /^#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/
const FORBIDDEN_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\u0400-\u04FF]/g
const NAME_RE = /^[^\s/]+\.(ts|tsx|sql|json|md|sh)$/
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
export function codeSpans(md: string): { path: string; symbols: string[] }[] {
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
