import { describe } from 'bun:test'
import { makeIbFakes } from './ib-fakes'
import { reverseRepoCases } from './ib-reverse-repo-cases'

describe('ib reverse threshold fake repositories', () => {
  reverseRepoCases(async () => makeIbFakes().repos)
})
