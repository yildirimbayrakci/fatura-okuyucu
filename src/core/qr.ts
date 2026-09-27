// GİB Karekod Standardı (e-Fatura / e-Arşiv) karekod içeriği ayrıştırıcı.
// Entegratörler anahtar adlarını farklı yazabiliyor: "vkntckn" / "VknTckn",
// "malhizmettoplam" / "MalHizmet", "kdvmatrah(20.00)" / "KdvMatrahi(20)" vb.
// Bu yüzden anahtarlar normalize edilip eş anlamlılarla eşleştirilir.

import { parseMachineNumber, round2 } from './money'
import type { VatLine } from './types'

export interface QrInvoiceData {
  sellerId?: string
  buyerId?: string
  scenario?: string
  type?: string
  date?: string
  no?: string
  ettn?: string
  currency?: string
  lineTotal?: number
  vat: VatLine[]
  taxInclusive?: number
  payable?: number
  /** Tanınmayan alanlar (olduğu gibi saklanır). */
  extra: Record<string, string>
}

export type QrParseResult =
  | { ok: true; data: QrInvoiceData }
  | { ok: false; reason: string }

export function normalizeKey(key: string): string {
  return key
    .trim()
    .replace(/[İIı]/g, 'i')
    .toLowerCase()
    .replace(/[\s_%-]+/g, '')
}

/** "20.00" -> 20, "%20" -> 20, "0" -> 0 */
function parseRate(s: string): number | undefined {
  const n = parseMachineNumber(s.replace('%', ''))
  return n === undefined ? undefined : round2(n)
}

function toStringValue(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return v.trim()
  return String(v)
}

/** JSON bozuksa "anahtar":"değer" çiftlerini düzenli ifadeyle toplar. */
function lenientPairs(s: string): Record<string, string> {
  const out: Record<string, string> = {}
  const re = /"([^"]+)"\s*:\s*"?([^",}\n]*)"?/g
  let m: RegExpExecArray | null
  while ((m = re.exec(s))) out[m[1]] = m[2].trim()
  return out
}

export function extractPairs(raw: string): Record<string, string> | undefined {
  const s = raw.replace(/^﻿/, '').trim()
  const start = s.indexOf('{')
  const end = s.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  const body = s.slice(start, end + 1)
  try {
    const obj = JSON.parse(body)
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(obj)) out[k] = toStringValue(v)
    return out
  } catch {
    const pairs = lenientPairs(body)
    return Object.keys(pairs).length ? pairs : undefined
  }
}

export function normalizeDate(s: string): string | undefined {
  const t = s.trim()
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = /^(\d{1,2})[-./](\d{1,2})[-./](\d{4})/.exec(t)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return undefined
}

export function parseQrPayload(raw: string): QrParseResult {
  const pairs = extractPairs(raw)
  if (!pairs) return { ok: false, reason: 'Karekod içeriği JSON değil' }

  const data: QrInvoiceData = { vat: [], extra: {} }
  const vatMap = new Map<number, { base?: number; amount?: number }>()
  const vatEntry = (rate: number) => {
    let e = vatMap.get(rate)
    if (!e) vatMap.set(rate, (e = {}))
    return e
  }

  for (const [origKey, value] of Object.entries(pairs)) {
    const k = normalizeKey(origKey)
    let m: RegExpExecArray | null
    if (k === 'avkntckn' || k === 'alicivkntckn' || k === 'alicivkn' || k === 'alicitckn') {
      data.buyerId = value.replace(/\D/g, '')
    } else if (k === 'vkntckn' || k === 'vkn' || k === 'tckn' || k === 'saticivkntckn' || k === 'gondericivkntckn') {
      data.sellerId = value.replace(/\D/g, '')
    } else if (k === 'senaryo') {
      data.scenario = value.trim().toUpperCase()
    } else if (k === 'tip' || k === 'faturatipi') {
      data.type = value.trim().toUpperCase()
    } else if (k === 'tarih' || k === 'faturatarihi') {
      data.date = normalizeDate(value)
    } else if (k === 'no' || k === 'faturano' || k === 'belgeno') {
      data.no = value.trim().toUpperCase()
    } else if (k === 'ettn' || k === 'uuid') {
      data.ettn = value.trim().toLowerCase()
    } else if (k === 'parabirimi' || k === 'dovizcinsi') {
      data.currency = value.trim().toUpperCase()
    } else if (/^malhizmet(toplam|tutari|toplamtutari|toplamtutar)?$/.test(k)) {
      data.lineTotal = parseMachineNumber(value)
    } else if ((m = /^kdvmatrah[i]?\((.*)\)$/.exec(k))) {
      const rate = parseRate(m[1])
      if (rate !== undefined) vatEntry(rate).base = parseMachineNumber(value)
    } else if ((m = /^hesaplanankdv\((.*)\)$/.exec(k))) {
      const rate = parseRate(m[1])
      if (rate !== undefined) vatEntry(rate).amount = parseMachineNumber(value)
    } else if (/^vergi(ler)?dahil(toplam)?(tutar[i]?)?$/.test(k)) {
      data.taxInclusive = parseMachineNumber(value)
    } else if ((m = /^odenecek(tutar[i]?)?(\((.*)\))?$/.exec(k))) {
      data.payable = parseMachineNumber(value)
      const cur = m[3]?.trim().toUpperCase()
      if (cur && /^[A-Z]{3}$/.test(cur) && !data.currency) data.currency = cur
    } else {
      data.extra[origKey] = value
    }
  }

  data.vat = [...vatMap.entries()]
    .map(([rate, e]) => {
      // Bazı entegratörler karekoda matrahı 0 yazıyor (KDV tutarı dolu): matrah yazılmamış sayılır
      const given = e.base === 0 && rate > 0 && (e.amount ?? 0) > 0 ? undefined : e.base
      const base = given ?? (e.amount !== undefined && rate > 0 ? round2((e.amount * 100) / rate) : 0)
      const amount = e.amount ?? round2((base * rate) / 100)
      return { rate, base, amount, derived: given === undefined ? true : undefined }
    })
    .sort((a, b) => b.rate - a.rate)

  if (!data.ettn && !data.no) return { ok: false, reason: 'Karekodda ETTN veya fatura numarası yok' }
  if (!data.sellerId && !data.buyerId) return { ok: false, reason: 'Karekodda VKN/TCKN yok' }
  return { ok: true, data }
}
