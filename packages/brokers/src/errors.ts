export type BrokerErrorKind = 'login' | 'unreachable' | 'refused' | 'parse'

/** `message` is already masked: it never carries a credential or a token. */
export class BrokerError extends Error {
  readonly kind: BrokerErrorKind
  readonly code: string
  constructor(kind: BrokerErrorKind, code: string, message?: string) {
    super(message ?? code)
    this.name = 'BrokerError'
    this.kind = kind
    this.code = code
  }
}
