export type PairSide = 'buy' | 'sell'
export type LineKind = 'same' | 'update' | 'differs' | 'new' | 'booked-only'

/** price: the fill price in myriadths; fee: cents, null = a row with no fee (the automatic fee). */
export interface PairItem {
  key: string
  price: bigint
  shares: number
  fee: number | null
  orderKey: string | null
  link: string | null
  /** Right keys this left item never pairs with, in any step. */
  apart?: readonly string[]
}

/** shares [booked, screenshot]; fill = left.price - right.price; fee [booked, screenshot] when the row has a fee and it differs (an `update` only), or when the row has none and the fill has one (`[fee, null]`: a replace resets the fill's fee to the automatic fee); apart = |left.price - right.price| (differs only). */
export interface PairNote {
  shares?: [number, number]
  fill?: bigint
  fee?: [number | null, number | null]
  apart?: bigint
}

export interface PairLine {
  kind: LineKind
  left: string | null
  right: string | null
  note: PairNote | null
}

/** D11: a new row whose nearest free fill was skipped for crossing; `crosses` is the drawn pair it would cross. */
export interface PairWhy {
  left: string
  nearest: string
  crosses: { left: string; right: string }
}

/**
 * crossed: left keys whose same-order pair was skipped for crossing (D11: hand only).
 * elsewhere: left keys whose link names an item that is not among the rights, that an earlier link took, or that the row is held apart from. They stay `new`.
 */
export interface PairResult {
  lines: PairLine[]
  why: PairWhy[]
  crossed: string[]
  elsewhere: string[]
}

interface Pair {
  l: number
  r: number
  kind: 'same' | 'update' | 'differs'
}

const absBig = (n: bigint): bigint => (n < 0n ? -n : n)
const cmpBig = (a: bigint, b: bigint): number => (a < b ? -1 : a > b ? 1 : 0)
const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

function sortColumn(side: PairSide, items: readonly PairItem[]): PairItem[] {
  return [...items].sort((a, b) => {
    const byPrice = side === 'buy' ? cmpBig(b.price, a.price) : cmpBig(a.price, b.price)
    if (byPrice !== 0) return byPrice
    if (a.orderKey !== b.orderKey) {
      if (a.orderKey === null) return 1
      if (b.orderKey === null) return -1
      return cmpStr(a.orderKey, b.orderKey)
    }
    return a.shares - b.shares || cmpStr(a.key, b.key)
  })
}

function sharesNote(booked: PairItem, shot: PairItem): Pick<PairNote, 'shares'> {
  return booked.shares === shot.shares ? {} : { shares: [booked.shares, shot.shares] }
}

/** A row with no fee that replaces a fill with one resets that fee to the automatic fee: the note says so. */
function feeResetNote(shot: PairItem, booked: PairItem): Pick<PairNote, 'fee'> {
  return shot.fee === null && booked.fee !== null ? { fee: [booked.fee, null] } : {}
}

function updateNote(shot: PairItem, booked: PairItem): PairNote | null {
  const note: PairNote = sharesNote(booked, shot)
  if (shot.price !== booked.price) note.fill = shot.price - booked.price
  if (shot.fee !== null && shot.fee !== booked.fee) note.fee = [booked.fee, shot.fee]
  else Object.assign(note, feeResetNote(shot, booked))
  return Object.keys(note).length === 0 ? null : note
}

export function pairGroup(side: PairSide, left: readonly PairItem[], right: readonly PairItem[]): PairResult {
  const lefts = sortColumn(side, left)
  const rights = sortColumn(side, right)
  const leftFree = lefts.map(() => true)
  const rightFree = rights.map(() => true)
  const drawn: Pair[] = []
  const crossed: string[] = []
  const elsewhere: string[] = []

  // Position of a price in the side's order: negative = a comes first.
  const order = (a: bigint, b: bigint): number => (side === 'buy' ? cmpBig(b, a) : cmpBig(a, b))
  const crossing = (l: number, r: number): Pair | null => {
    let nearest: Pair | null = null
    for (const p of drawn) {
      const dl = order(lefts[p.l]!.price, lefts[l]!.price)
      const dr = order(rights[p.r]!.price, rights[r]!.price)
      if ((dl < 0 && dr > 0) || (dl > 0 && dr < 0)) {
        if (nearest === null || Math.abs(p.l - l) < Math.abs(nearest.l - l)) nearest = p
      }
    }
    return nearest
  }
  const draw = (l: number, r: number, kind: Pair['kind']): void => {
    leftFree[l] = false
    rightFree[r] = false
    drawn.push({ l, r, kind })
  }

  const held = (a: PairItem, b: PairItem): boolean => a.apart?.includes(b.key) === true
  const identical = (a: PairItem, b: PairItem): boolean =>
    a.shares === b.shares && a.price === b.price && (a.fee === null || a.fee === b.fee)

  // Step 1b: links. A linked left item pairs with the item it names when that is free, not held apart and crossing nothing: `same` when the two
  // are identical by step 2's test, else `update`. It pairs with no other item. A link whose fill is missing, taken or held apart reports
  // `elsewhere`; a crossing link reports `crossed`. Either way the item stays `new`.
  const linked = (a: PairItem): boolean => a.link !== null
  lefts.forEach((a, l) => {
    if (!linked(a)) return
    const r = rights.findIndex((b) => b.key === a.link)
    if (r < 0 || !rightFree[r] || held(a, rights[r]!)) {
      elsewhere.push(a.key)
      return
    }
    if (crossing(l, r) !== null) {
      crossed.push(a.key)
      return
    }
    const b = rights[r]!
    const sameOrder = a.orderKey === null || b.orderKey === null || a.orderKey === b.orderKey
    draw(l, r, identical(a, b) && sameOrder ? 'same' : 'update')
  })

  // Step 2: identical, in passes: equal order keys, then both rows typed, then either row typed.
  const identicalPass = (accept: (a: PairItem, b: PairItem) => boolean): void => {
    lefts.forEach((a, l) => {
      if (!leftFree[l] || linked(a)) return
      for (let r = 0; r < rights.length; r++) {
        const b = rights[r]!
        if (!rightFree[r] || held(a, b) || !identical(a, b) || !accept(a, b) || crossing(l, r) !== null) continue
        draw(l, r, 'same')
        return
      }
    })
  }
  identicalPass((a, b) => a.orderKey !== null && a.orderKey === b.orderKey)
  identicalPass((a, b) => a.orderKey === null && b.orderKey === null)
  identicalPass((a, b) => a.orderKey === null || b.orderKey === null)

  // Step 3: same order (equal non-null order keys; a linked item was dealt with in step 1b). A row whose same-order candidates all cross is
  // `crossed` and keeps a why note naming its nearest same-order fill and the pair that blocks it.
  const skipped = new Map<number, PairWhy>()
  lefts.forEach((a, l) => {
    if (!leftFree[l] || linked(a) || a.orderKey === null) return
    const candidates: number[] = []
    rights.forEach((b, r) => {
      if (rightFree[r] && b.orderKey === a.orderKey && !held(a, b)) candidates.push(r)
    })
    if (candidates.length === 0) return
    const pick = candidates.find((r) => crossing(l, r) === null)
    if (pick === undefined) {
      crossed.push(a.key)
      const nearest = [...candidates].sort((x, y) => cmpBig(absBig(a.price - rights[x]!.price), absBig(a.price - rights[y]!.price)) || x - y)[0]!
      const blocker = crossing(l, nearest)!
      skipped.set(l, { left: a.key, nearest: rights[nearest]!.key, crosses: { left: lefts[blocker.l]!.key, right: rights[blocker.r]!.key } })
    } else draw(l, pick, 'update')
  })

  // Step 4: nearest. Two known orders never pair here (decision 15): a candidate needs a row with no known order on at least one side.
  const candidates: { l: number; r: number; apart: bigint; shareGap: number }[] = []
  lefts.forEach((a, l) => {
    if (!leftFree[l] || linked(a)) return
    rights.forEach((b, r) => {
      if (rightFree[r] && !held(a, b) && (a.orderKey === null || b.orderKey === null)) candidates.push({ l, r, apart: absBig(a.price - b.price), shareGap: Math.abs(a.shares - b.shares) })
    })
  })
  candidates.sort((x, y) => cmpBig(x.apart, y.apart) || x.shareGap - y.shareGap || x.l - y.l || x.r - y.r)
  const reached = new Set<number>()
  for (const c of candidates) {
    if (!leftFree[c.l] || !rightFree[c.r]) continue
    const blocker = crossing(c.l, c.r)
    const first = !reached.has(c.l)
    reached.add(c.l)
    if (blocker === null) {
      draw(c.l, c.r, 'differs')
    } else if (first && !skipped.has(c.l)) {
      skipped.set(c.l, {
        left: lefts[c.l]!.key,
        nearest: rights[c.r]!.key,
        crosses: { left: lefts[blocker.l]!.key, right: rights[blocker.r]!.key },
      })
    }
  }
  const why = [...skipped.entries()]
    .filter(([l]) => leftFree[l])
    .sort(([x], [y]) => x - y)
    .map(([, w]) => w)

  // Output: anchors by left price, right price, then column positions; the free items of each
  // column go between them by price (ties by column position), merged left first on a tie.
  const anchors = [...drawn].sort(
    (x, y) =>
      order(lefts[x.l]!.price, lefts[y.l]!.price) || order(rights[x.r]!.price, rights[y.r]!.price) || x.l - y.l || x.r - y.r,
  )
  const gapOf = (priceBefore: (a: Pair) => number, pos: number, posOf: (a: Pair) => number): number => {
    let g = 0
    while (g < anchors.length) {
      const c = priceBefore(anchors[g]!)
      if (!(c < 0 || (c === 0 && posOf(anchors[g]!) < pos))) break
      g++
    }
    return g
  }
  const gaps: { l: number[]; r: number[] }[] = Array.from({ length: anchors.length + 1 }, () => ({ l: [], r: [] }))
  lefts.forEach((a, l) => {
    if (leftFree[l]) gaps[gapOf((p) => order(lefts[p.l]!.price, a.price), l, (p) => p.l)]!.l.push(l)
  })
  rights.forEach((b, r) => {
    if (rightFree[r]) gaps[gapOf((p) => order(rights[p.r]!.price, b.price), r, (p) => p.r)]!.r.push(r)
  })
  // Left first on a tie; no pair of free rows shares a gap, so through pairGroup the tie is never reached.
  const leftFirst = (a: PairItem, b: PairItem): boolean => order(a.price, b.price) <= 0
  const lines: PairLine[] = []
  const flush = (gap: { l: number[]; r: number[] }): void => {
    let i = 0
    let j = 0
    while (i < gap.l.length || j < gap.r.length) {
      if (i < gap.l.length && (j >= gap.r.length || leftFirst(lefts[gap.l[i]!]!, rights[gap.r[j]!]!))) {
        lines.push({ kind: 'new', left: lefts[gap.l[i++]!]!.key, right: null, note: null })
      } else {
        lines.push({ kind: 'booked-only', left: null, right: rights[gap.r[j++]!]!.key, note: null })
      }
    }
  }
  anchors.forEach((p, g) => {
    flush(gaps[g]!)
    const a = lefts[p.l]!
    const b = rights[p.r]!
    const note =
      p.kind === 'same'
        ? null
        : p.kind === 'update'
          ? updateNote(a, b)
          : { apart: absBig(a.price - b.price), ...sharesNote(b, a), ...feeResetNote(a, b) }
    lines.push({ kind: p.kind, left: a.key, right: b.key, note })
  })
  flush(gaps[anchors.length]!)

  return { lines, why, crossed, elsewhere }
}
