import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..', '..', '..')

test("both Dockerfile stages copy every workspace package's package.json", () => {
  const dockerfile = readFileSync(join(root, 'Dockerfile'), 'utf8').split('\n')
  const names = readdirSync(join(root, 'packages'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  expect(names.length).toBeGreaterThan(0)
  for (const name of names) {
    const line = `COPY packages/${name}/package.json packages/${name}/`
    expect({ name, copies: dockerfile.filter((l) => l.trim() === line).length }).toEqual({ name, copies: 2 })
  }
})
