/**
 * The expected table of the sample screenshots, `resources/trade_images/expected.json`: what the vision read must give for each image under
 * `resources/trade_images/`. A key is the path under that folder (`mpop/IMG_2109.jpg`, `samples/12.jpg`). The hand-built samples (`mpop/`) are
 * read off the pictures by eye and must be read EXACTLY: `fills: []` means every row is unexecuted (체결수량 0), the read must be empty; in
 * `orderPrice`, `orderedShares` and `orderTime`, `null` means the picture has no such column, so the read must omit it; `orderType` of the multi-day
 * view is the bare "매수" / "매도". The multi-day view carries the trade date (매매일, the upper date of a row), never the settlement date (결제일);
 * the single-day view carries the filter bar's 일자 on every fill. A sample pulled from production (`samples/`, `mode: "at-least"`) is read "at
 * least these": every expected fill must be read, other fills do not fail it, and a `null` field is not asserted.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface ExpectedFill {
  side: 'buy' | 'sell'
  ticker: string
  shares: number
  price: string
  date: string | null
  orderType: string | null
  orderPrice: string | null
  orderedShares: number | null
  orderTime: string | null
}

/** The rows of the account bar (account number, holder name) in a full-height sample, as the read reports them: 0-1000 of the height. */
export interface ExpectedAccount {
  from: number
  to: number
}

export interface ExpectedImage {
  note: string
  fills: ExpectedFill[]
  /** The account rows the read must report so that a band (the rows plus 1% each side) covers `from`..`to`; absent in the cropped samples, which show none, and never checked in an "at-least" sample. */
  account?: ExpectedAccount
  /** `exact` (the default): the read gives these fills and no other. `at-least`: it gives these and may give more. */
  mode?: 'exact' | 'at-least'
  /** The day to give the model as "today" (its 45-day window); the check's own sample day when absent. */
  today?: string
}

export const TRADE_IMAGES_DIR = join(import.meta.dir, '..', 'resources', 'trade_images')
export const EXPECTED_FILE = join(TRADE_IMAGES_DIR, 'expected.json')

export type ExpectedTable = Record<string, ExpectedImage>

/** The table of a file, empty when there is none; a file that is not a table of entries with `fills` throws. */
export function readExpected(file: string = EXPECTED_FILE): ExpectedTable {
  if (!existsSync(file)) return {}
  const table = JSON.parse(readFileSync(file, 'utf8')) as ExpectedTable
  for (const [image, entry] of Object.entries(table)) {
    if (typeof entry?.note !== 'string' || !Array.isArray(entry.fills)) throw new Error(`${file}: the entry for ${image} has no note or no fills`)
  }
  return table
}

/** Writes the table with its entries in the order held, two-space indented, ending in a newline (a stable diff for the owner to review). */
export function writeExpected(table: ExpectedTable, file: string = EXPECTED_FILE): void {
  writeFileSync(file, `${JSON.stringify(table, null, 2)}\n`)
}
