import { BrokerError } from '@st/brokers'

/** A failure's kind for a log line, never its message: a `BrokerError` kind, else the error's class name. */
export const kindOf = (e: unknown): string => (e instanceof BrokerError ? e.kind : e instanceof Error ? e.name : 'error')
