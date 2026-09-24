// Fotoğraftaki OCR satırlarından fişler.

import { segmentReceipts, toBoxes, type OcrLineIn } from './layout'
import { parseReceipt, type ParsedReceipt } from './parse'

export type { OcrLineIn } from './layout'
export type { ParsedReceipt, ReceiptItem } from './parse'

export function parseReceiptsFromOcr(lines: OcrLineIn[]): ParsedReceipt[] {
  return segmentReceipts(toBoxes(lines)).map(parseReceipt)
}
