// Fotoğraftaki OCR satırlarından fişler ve fiş biçimli e-Arşiv faturalar.

import { segmentReceipts, toBoxes, type OcrLineIn } from './layout'
import { parseReceipt, type ParsedReceipt } from './parse'
import { parseSlip, type ParsedSlip } from './slip'

export type { OcrLineIn } from './layout'
export type { ParsedReceipt, ReceiptItem } from './parse'
export type { ParsedSlip } from './slip'

export function parsePhotoDocs(lines: OcrLineIn[]): { receipts: ParsedReceipt[]; slips: ParsedSlip[] } {
  const regions = segmentReceipts(toBoxes(lines))
  return {
    receipts: regions.filter((r) => !r.kind).map(parseReceipt),
    slips: regions.filter((r) => r.kind === 'earsiv').map(parseSlip),
  }
}

export function parseReceiptsFromOcr(lines: OcrLineIn[]): ParsedReceipt[] {
  return parsePhotoDocs(lines).receipts
}
