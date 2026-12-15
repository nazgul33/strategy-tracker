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
}

/** shares [booked, screenshot]; fill = left.price - right.price; fee [booked, screenshot] only when the row has a fee and it differs; apart = |left.price - right.price| (differs only). */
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

/** crossed: left keys whose same-order pair was skipped for crossing (D11: hand only). */
export interface PairResult {
  lines: PairLine[]
  why: PairWhy[]
  crossed: string[]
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

function updateNote(shot: PairItem, booked: PairItem): PairNote | null {
  const note: PairNote = sharesNote(booked, shot)
  if (shot.price !== booked.price) note.fill = shot.price - booked.price
  if (shot.fee !== null && shot.fee !== booked.fee) note.fee = [booked.fee, shot.fee]
  return Object.keys(note).length === 0 ? null : note
}

export function pairGroup(side: PairSide, left: readonly PairItem[], right: readonly PairItem[]): PairResult {
  const lefts = sortColumn(side, left)
  const rights = sortColumn(side, right)
  const leftFree = lefts.map(() => true)
  const rightFree = rights.map(() => true)
  const drawn: Pair[] = []
  const crossed: string[] = []

  const crossing = (l: number, r: number): Pair | null => {
    let nearest: Pair | null = null
    for (const p of drawn) {
      if ((p.l < l && p.r > r) || (p.l > l && p.r < r)) {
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

  // Step 2: identical.
  lefts.forEach((a, l) => {
    for (let r = 0; r < rights.length; r++) {
      const b = rights[r]!
      if (!rightFree[r]) continue
      if (a.shares !== b.shares || a.price !== b.price) continue
      if (a.fee !== null && a.fee !== b.fee) continue
      if (a.orderKey !== null && b.orderKey !== null && a.orderKey !== b.orderKey) continue
      if (crossing(l, r) !== null) continue
      draw(l, r, 'same')
      return
    }
  })

  // Step 3: same order (the link first, then equal non-null order keys).
  lefts.forEach((a, l) => {
    if (!leftFree[l]) return
    const candidates: number[] = []
    const linked = a.link === null ? -1 : rights.findIndex((b) => b.key === a.link)
    if (linked >= 0 && rightFree[linked]) candidates.push(linked)
    if (a.orderKey !== null) {
      rights.forEach((b, r) => {
        if (rightFree[r] && r !== linked && b.orderKey === a.orderKey) candidates.push(r)
      })
    }
    if (candidates.length === 0) return
    const pick = candidates.find((r) => crossing(l, r) === null)
    if (pick === undefined) crossed.push(a.key)
    else draw(l, pick, 'update')
  })

  // Step 4: nearest.
  const candidates: { l: number; r: number; apart: bigint; shareGap: number }[] = []
  lefts.forEach((a, l) => {
    if (!leftFree[l]) return
    rights.forEach((b, r) => {
      if (rightFree[r]) candidates.push({ l, r, apart: absBig(a.price - b.price), shareGap: Math.abs(a.shares - b.shares) })
    })
  })
  candidates.sort((x, y) => cmpBig(x.apart, y.apart) || x.shareGap - y.shareGap || x.l - y.l || x.r - y.r)
  const reached = new Set<number>()
  const skipped = new Map<number, PairWhy>()
  for (const c of candidates) {
    if (!leftFree[c.l] || !rightFree[c.r]) continue
    const blocker = crossing(c.l, c.r)
    const first = !reached.has(c.l)
    reached.add(c.l)
    if (blocker === null) {
      draw(c.l, c.r, 'differs')
    } else if (first) {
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

  // Output: anchors in column order, the free items of both columns merged between them.
  const anchors = [...drawn].sort((x, y) => x.l - y.l)
  const lines: PairLine[] = []
  let nextL = 0
  let nextR = 0
  const leftFirst = (a: PairItem, b: PairItem): boolean => (side === 'buy' ? a.price >= b.price : a.price <= b.price)
  const flush = (untilL: number, untilR: number): void => {
    while (true) {
      while (nextL < untilL && !leftFree[nextL]) nextL++
      while (nextR < untilR && !rightFree[nextR]) nextR++
      const hasL = nextL < untilL
      const hasR = nextR < untilR
      if (!hasL && !hasR) break
      if (hasL && (!hasR || leftFirst(lefts[nextL]!, rights[nextR]!))) {
        lines.push({ kind: 'new', left: lefts[nextL]!.key, right: null, note: null })
        nextL++
      } else {
        lines.push({ kind: 'booked-only', left: null, right: rights[nextR]!.key, note: null })
        nextR++
      }
    }
    nextL = untilL
    nextR = untilR
  }
  for (const p of anchors) {
    flush(p.l, p.r)
    const a = lefts[p.l]!
    const b = rights[p.r]!
    const note =
      p.kind === 'same'
        ? null
        : p.kind === 'update'
          ? updateNote(a, b)
          : { apart: absBig(a.price - b.price), ...sharesNote(b, a) }
    lines.push({ kind: p.kind, left: a.key, right: b.key, note })
    nextL = p.l + 1
    nextR = p.r + 1
  }
  flush(lefts.length, rights.length)

  return { lines, why, crossed }
}
