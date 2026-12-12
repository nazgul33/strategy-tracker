import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const GLOB_CHARS_RE = /[*?{]/
const NAME_ROOTS = ['apps', 'packages', 'scripts', 'docs', 'resources', 'prod_helpers']

export interface Repo {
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
export function makeRepo(root: string): Repo {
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

