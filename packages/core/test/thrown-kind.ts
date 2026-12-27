import { DomainError } from '../src/domain'

/** The kind of the DomainError `fn` throws; undefined when it returns. */
export function thrownKind(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    if (!(e instanceof DomainError)) throw e
    return e.kind
  }
  return undefined
}
