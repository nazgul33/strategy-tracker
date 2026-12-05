/**
 * The coverage tool for moving AGENTS.md into the indexed tree under docs/agentic_dev/.
 *
 * It cuts AGENTS.md as of a base commit (216bf95 unless `--base` names another) into numbered units and lists the backticked tokens of a unit
 * that no doc holds yet. The ledger that assigns every unit a destination is
 * docs/superpowers/followups/2026-12-05-agentic-dev-docs-followups.md; its "Dropped tokens" section names the tokens left out on purpose.
 *
 *   bun scripts/agentic-docs-coverage.ts list
 *   bun scripts/agentic-docs-coverage.ts show <ids...>
 *   bun scripts/agentic-docs-coverage.ts missing [<ids...>] [--with-agents] [--base <rev>]
 *
 * `missing` reads every .md file under docs/agentic_dev/ (and the current AGENTS.md with `--with-agents`) and exits 1 when it printed anything.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type Unit = { id: string; section: string; text: string }

type Cut = 'bullets' | 'sentences' | 'fence' | 'whole'

const SECTIONS: Record<string, { letter: string; cut: Cut }> = {
  'Important Directive for Agents.': { letter: 'D', cut: 'bullets' },
  'Project overview': { letter: 'O', cut: 'sentences' },
  'Repo map': { letter: 'R', cut: 'fence' },
  Commands: { letter: 'K', cut: 'bullets' },
  'Test matrix': { letter: 'T', cut: 'whole' },
  'Calendar data maintenance': { letter: 'M', cut: 'whole' },
  Conventions: { letter: 'C', cut: 'bullets' },
}

const SENTENCE_BREAK = /(?<=\.)\s+(?=[A-Z])/
const DEFAULT_BASE = '216bf95'
const ROOT = join(import.meta.dir, '..')
const DOCS_DIR = 'docs/agentic_dev'
const FOLLOWUPS = 'docs/superpowers/followups/2026-12-05-agentic-dev-docs-followups.md'

const isFence = (line: string): boolean => line.startsWith('```')

/** The `## ` sections of a Markdown file, in file order; a `## ` line inside a code fence is no heading. */
function sectionsOf(md: string): { title: string; body: string[] }[] {
  const out: { title: string; body: string[] }[] = []
  let current: { title: string; body: string[] } | null = null
  let inFence = false
  for (const line of md.split(/\r?\n/)) {
    if (isFence(line)) inFence = !inFence
    if (!inFence && line.startsWith('## ')) {
      current = { title: line.slice(3).trim(), body: [] }
      out.push(current)
    } else if (!inFence && line.startsWith('# ')) {
      current = null
    } else if (current) {
      current.body.push(line)
    }
  }
  return out
}

/** One text per `- ` bullet; a non-empty line that is no bullet continues the bullet before it. */
function bulletsOf(body: string[]): string[] {
  const out: string[] = []
  for (const line of body) {
    if (line.startsWith('- ')) out.push(line)
    else if (line.trim() !== '' && out.length > 0) out[out.length - 1] += `\n${line}`
  }
  return out
}

function sentencesOf(body: string[]): string[] {
  const paragraph = body.map((l) => l.trim()).filter((l) => l !== '').join(' ')
  return paragraph === '' ? [] : paragraph.split(SENTENCE_BREAK)
}

/** The non-empty lines inside the section's first code fence, as they stand. */
function fenceLinesOf(body: string[]): string[] {
  const start = body.findIndex(isFence)
  if (start < 0) return []
  const out: string[] = []
  for (const line of body.slice(start + 1)) {
    if (isFence(line)) break
    if (line.trim() !== '') out.push(line)
  }
  return out
}

function piecesOf(cut: Cut, body: string[]): string[] {
  if (cut === 'bullets') return bulletsOf(body)
  if (cut === 'sentences') return sentencesOf(body)
  if (cut === 'fence') return fenceLinesOf(body)
  const whole = body.join('\n').trim()
  return whole === '' ? [] : [whole]
}

export function unitsOf(agentsMd: string): Unit[] {
  const counts = new Map<string, number>()
  const units: Unit[] = []
  for (const { title, body } of sectionsOf(agentsMd)) {
    const kind = SECTIONS[title]
    if (!kind) continue
    for (const text of piecesOf(kind.cut, body)) {
      const n = (counts.get(kind.letter) ?? 0) + 1
      counts.set(kind.letter, n)
      units.push({ id: `${kind.letter}-${String(n).padStart(2, '0')}`, section: title, text })
    }
  }
  return units
}

export function backticked(text: string): string[] {
  return [...text.matchAll(/`([^`\n]+)`/g)].map((m) => m[1])
}

export function droppedTokens(followupsMd: string): Set<string> {
  const out = new Set<string>()
  let inside = false
  for (const line of followupsMd.split(/\r?\n/)) {
    if (line.startsWith('## ')) {
      inside = line.slice(3).trim() === 'Dropped tokens'
      continue
    }
    if (!inside || !line.startsWith('- ')) continue
    const first = backticked(line)[0]
    if (first !== undefined) out.add(first)
  }
  return out
}

export function missingTokens(unit: Unit, corpus: string, dropped: Set<string>): string[] {
  const distinct = [...new Set(backticked(unit.text))]
  return distinct.filter((token) => !dropped.has(token) && !corpus.includes(token))
}

/** The preview `list` prints: line breaks and tabs read as one space, cut to 80 characters. */
export function preview(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ').replace(/\t/g, ' ').slice(0, 80)
}

function baseAgents(rev: string): string {
  const git = Bun.spawnSync(['git', 'show', `${rev}:AGENTS.md`], { cwd: ROOT, stdout: 'pipe', stderr: 'pipe' })
  if (git.exitCode !== 0) throw new Error(`git show ${rev}:AGENTS.md failed: ${git.stderr.toString().trim()}`)
  return git.stdout.toString()
}

function readIfThere(path: string): string {
  const full = join(ROOT, path)
  return existsSync(full) ? readFileSync(full, 'utf8') : ''
}

function docsCorpus(withAgents: boolean): string {
  const parts: string[] = []
  const dir = join(ROOT, DOCS_DIR)
  if (existsSync(dir)) {
    const files = [...new Bun.Glob('**/*.md').scanSync({ cwd: dir })].sort()
    for (const file of files) parts.push(readFileSync(join(dir, file), 'utf8'))
  }
  if (withAgents) parts.push(readIfThere('AGENTS.md'))
  return parts.join('\n')
}

type Args = { command: string; ids: string[]; withAgents: boolean; base: string }

function parseArgs(argv: string[]): Args {
  const [command = '', ...rest] = argv
  const args: Args = { command, ids: [], withAgents: false, base: DEFAULT_BASE }
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]
    if (arg === '--with-agents') args.withAgents = true
    else if (arg === '--base') {
      const rev = rest[++i]
      if (rev === undefined) throw new Error('--base needs a revision')
      args.base = rev
    } else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`)
    else args.ids.push(arg)
  }
  return args
}

function pick(units: Unit[], ids: string[]): Unit[] {
  if (ids.length === 0) return units
  const byId = new Map(units.map((u) => [u.id, u]))
  const unknown = ids.filter((id) => !byId.has(id))
  if (unknown.length > 0) throw new Error(`unknown unit ${unknown.join(', ')}`)
  return ids.map((id) => byId.get(id)!)
}

const USAGE = 'usage: bun scripts/agentic-docs-coverage.ts list | show <ids...> | missing [<ids...>] [--with-agents] [--base <rev>]'

function main(argv: string[]): number {
  const args = parseArgs(argv)
  if (!['list', 'show', 'missing'].includes(args.command)) {
    console.error(USAGE)
    return 2
  }
  const units = unitsOf(baseAgents(args.base))
  if (args.command === 'list') {
    for (const u of units) console.log(`${u.id}\t${preview(u.text)}`)
    return 0
  }
  if (args.command === 'show') {
    if (args.ids.length === 0) throw new Error('show needs at least one unit id')
    for (const u of pick(units, args.ids)) console.log(`== ${u.id} (${u.section}) ==\n${u.text}\n`)
    return 0
  }
  const corpus = docsCorpus(args.withAgents)
  const dropped = droppedTokens(readIfThere(FOLLOWUPS))
  let printed = 0
  for (const u of pick(units, args.ids)) {
    for (const token of missingTokens(u, corpus, dropped)) {
      console.log(`${u.id}\t${token}`)
      printed++
    }
  }
  return printed > 0 ? 1 : 0
}

if (import.meta.main) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err))
    process.exitCode = 2
  }
}
