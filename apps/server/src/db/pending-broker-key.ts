/** A stored null broker fill id reads as no key at all, so a screenshot row has the keys it had before the column existed. */
export function withoutNullBrokerFillId<T extends { brokerFillId: number | null }>(row: T): Omit<T, 'brokerFillId'> & { brokerFillId?: number } {
  const { brokerFillId, ...rest } = row
  return brokerFillId === null ? rest : { ...rest, brokerFillId }
}
