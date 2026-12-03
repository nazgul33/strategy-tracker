import { describe } from 'bun:test'
import { makeIbFakes } from './ib-fakes'
import { reverseRepoCases } from './ib-reverse-repo-cases'
import { reversePriceRepoCases } from './ib-reverse-repo-cases-price'

describe('ib reverse threshold fake repositories', () => {
  reverseRepoCases(async () => makeIbFakes().repos)
  reversePriceRepoCases(async () => makeIbFakes().repos)
})
