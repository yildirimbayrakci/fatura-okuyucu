// Zor okunan fişler için ikinci okuma: fiş, tam çözünürlüklü fotoğraftan kesilip büyük boyutta (ve gerekirse
// soluk baskı iyileştirmesiyle) yeniden okunur. Okumalar arasından kontrolleri en çok geçen seçilir; seçilende
// eksik kalan kimlik / tarih alanları diğer okumalardan tamamlanır.

import { parseReceiptsFromOcr, type OcrLineIn } from './index'
import { revalidate, type ParsedReceipt } from './parse'

/** Ayarlar'daki fiş okuma kipi. */
export type ReceiptOcrMode = 'fast' | 'suspicious' | 'all'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** Bir fiş bölgesinin ek okumaları (her biri tüm fotoğraf koordinatlarında satırlar). */
export interface RefineInput {
  region: Rect
  variants: { lines: OcrLineIn[] }[]
}

export function needsRefine(p: ParsedReceipt): boolean {
  return p.confidence < 1 || p.total === undefined
}

/** Kipe göre ikinci okumaya gönderilecek fiş bölgeleri. */
export function regionsToRefine(receipts: ParsedReceipt[], mode: ReceiptOcrMode): Rect[] {
  if (mode === 'fast') return []
  return receipts.filter((p) => mode === 'all' || needsRefine(p)).map((p) => p.region)
}

function intersection(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

/** Kesilen görüntüde bulunan fişlerden, hedef bölgeyle en çok örtüşeni (kenardan taşan komşu fişler elenir). */
export function selectInRegion(found: ParsedReceipt[], region: Rect): ParsedReceipt | undefined {
  let best: ParsedReceipt | undefined
  let bestArea = 0
  for (const f of found) {
    const a = intersection(f.region, region)
    const min = Math.min(f.region.w * f.region.h, region.w * region.h)
    if (a > bestArea && min > 0 && a >= min * 0.3) {
      best = f
      bestArea = a
    }
  }
  return best
}

export function receiptScore(p: ParsedReceipt): number {
  return (
    p.confidence * 10 +
    (p.total !== undefined ? 2 : 0) +
    (p.taxId ? 1 : 0) +
    (p.date ? 1 : 0) +
    (p.fisNo ? 0.5 : 0) +
    Math.min(p.items.length, 10) * 0.05
  )
}

const FILLABLE = ['businessName', 'taxId', 'taxIdKind', 'taxOffice', 'date', 'time', 'fisNo', 'zNo', 'ekuNo', 'deviceSerial'] as const

/**
 * İlk okuma ile ek okumalar arasından en iyisini seçer. Eşitlikte sonraki (daha büyük boyutlu) okuma tercih edilir.
 * Seçilen okumada eksik kimlik / tarih / numara alanları diğerlerinden tamamlanır; bölge ilk okumanınki kalır.
 */
export function pickBest(original: ParsedReceipt, candidates: ParsedReceipt[]): { receipt: ParsedReceipt; refined: boolean } {
  const all = [original, ...candidates]
  let best = original
  for (const c of candidates) if (receiptScore(c) >= receiptScore(best)) best = c
  const others = all.filter((c) => c !== best).sort((a, b) => receiptScore(b) - receiptScore(a))
  let merged: ParsedReceipt = { ...best, region: original.region }
  let filled = false
  // Tek rakamı düzeltilerek alınmış vergi no yerine başka okumada doğrudan geçerli okunan tercih edilir
  const direct = merged.taxIdRead ? others.find((o) => o.taxId && !o.taxIdRead) : undefined
  if (direct) {
    merged = { ...merged, taxId: direct.taxId, taxIdKind: direct.taxIdKind, taxIdRead: undefined }
    filled = true
  }
  for (const k of FILLABLE) {
    if (merged[k] !== undefined) continue
    const src = others.find((o) => o[k] !== undefined)
    if (src) {
      merged = { ...merged, [k]: src[k], ...(k === 'taxId' ? { taxIdRead: src.taxIdRead } : {}) }
      filled = true
    }
  }
  if (!merged.otherIds.length) merged.otherIds = others.find((o) => o.otherIds.length)?.otherIds ?? []
  if (filled) merged = revalidate(merged)
  return { receipt: merged, refined: best !== original || filled }
}

/** Ek okumaları fişe uygular (ilk okumadaki fişin bölgesine denk gelen girdi varsa). */
export function applyRefinement(p: ParsedReceipt, refine: RefineInput[] | undefined): { receipt: ParsedReceipt; refined: boolean } {
  const input = refine?.find((r) => r.region.x === p.region.x && r.region.y === p.region.y && r.region.w === p.region.w && r.region.h === p.region.h)
  if (!input) return { receipt: p, refined: false }
  const candidates = input.variants
    .map((v) => selectInRegion(parseReceiptsFromOcr(v.lines), p.region))
    .filter((c): c is ParsedReceipt => !!c)
  return pickBest(p, candidates)
}

/** Yalnız ek okumalardan (ilk okuma elde değilken, ör. elle yeniden okuma) en iyi fiş. */
export function bestOfVariants(variants: { lines: OcrLineIn[] }[], region: Rect): ParsedReceipt | undefined {
  const candidates = variants.map((v) => selectInRegion(parseReceiptsFromOcr(v.lines), region)).filter((c): c is ParsedReceipt => !!c)
  if (!candidates.length) return undefined
  const [first, ...rest] = candidates
  return { ...pickBest(first, rest).receipt, region }
}
