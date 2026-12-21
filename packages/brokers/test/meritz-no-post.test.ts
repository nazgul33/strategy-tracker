import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'

test('the Meritz adapter sends no POST but the token request', () => {
  const dir = new URL('../src/meritz/', import.meta.url)
  const found: string[] = []
  for (const name of readdirSync(dir)) {
    const text = readFileSync(new URL(name, dir), 'utf8')
    const count = (text.match(/method: 'POST'/g) ?? []).length + (text.match(/"POST"/g) ?? []).length
    for (let i = 0; i < count; i++) found.push(name)
  }
  expect(found).toEqual(['token.ts'])
})
