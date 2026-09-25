// Mükellef + dönem raporları: KDV özeti, Ba/Bs listesi, satış faturası numara boşlukları, dönem kontrol listesi.
// Beyanname hazırlığına yardım içindir; resmi form üretmez.

import { isVehicle } from './docTypes'
import { isStandardInvoiceNo } from './ids'
import { round2 } from './money'
import { isReceipt } from './receipt/toInvoice'
import { isReturn, type Row } from './report'
import type { Db } from './types'

/** Ba/Bs bildirim sınırı (KDV hariç, aylık, kişi/kurum başına). Ayarlardan değiştirilebilir. */
export const DEFAULT_BABS_LIMIT = 5000

export function babsLimitOf(db: Db): number {
  const v = db.settings.babsLimit
  return typeof v === 'number' && v > 0 ? v : DEFAULT_BABS_LIMIT
}

/** Rapora girecek satırlar: mükellefin dönemdeki, "Hariç" olmayan belgeleri. */
export function periodRows(rows: Row[], clientId: string, period: string): Row[] {
  return rows.filter((r) => r.clientId === clientId && r.period === period && r.status !== 'excluded')
}

const isTry = (r: Row) => (r.inv.currency || 'TRY') === 'TRY'

// ---------------------------------------------------------------- KDV özeti

export interface VatRateRow {
  rate: number
  count: number
  base: number
  vat: number
  withholding: number
}

export interface VatSide {
  rates: VatRateRow[]
  total: VatRateRow
  /** Belge sayısı (fişler dahil) */
  docs: number
  receipts: number
  returns: number
}

export interface VatReport {
  /** Satışlar: hesaplanan KDV */
  out: VatSide
  /** Alışlar: indirilecek KDV */
  in: VatSide
  /** Satışta alıcının tevkif ettiği KDV (satıcı ödemez) */
  withheldBySales: number
  /** Beyan edilecek hesaplanan KDV = satış KDV'si − tevkif edilen kısım */
  outputDue: number
  /** Alışlardaki tevkifat: KDV-2 ile sorumlu sıfatıyla beyan edilir */
  kdv2: number
  /** Bu dönemin farkı: + ödenecek, − sonraki döneme devreden (önceki dönem devri hariç) */
  net: number
  /** TL dışı para birimindeki belgeler (toplamlara katılmadı) */
  foreign: number
}

function vatSide(rows: Row[]): VatSide {
  const map = new Map<number, VatRateRow>()
  const withholding = new Map<number, number>()
  for (const r of rows) {
    // Tevkifatı, belgedeki oranlara KDV tutarı oranında dağıt (çoğu belgede tek oran vardır).
    const vatSum = r.inv.vat.reduce((s, v) => s + v.amount, 0)
    for (const v of r.inv.vat) {
      let e = map.get(v.rate)
      if (!e) map.set(v.rate, (e = { rate: v.rate, count: 0, base: 0, vat: 0, withholding: 0 }))
      e.count++
      e.base = round2(e.base + v.base)
      e.vat = round2(e.vat + v.amount)
      const w = r.inv.withholding && vatSum > 0 ? (r.inv.withholding * v.amount) / vatSum : 0
      withholding.set(v.rate, (withholding.get(v.rate) ?? 0) + w)
    }
  }
  const rates = [...map.values()].sort((a, b) => b.rate - a.rate).map((e) => ({ ...e, withholding: round2(withholding.get(e.rate) ?? 0) }))
  const total = rates.reduce(
    (t, e) => ({ ...t, count: t.count + e.count, base: round2(t.base + e.base), vat: round2(t.vat + e.vat), withholding: round2(t.withholding + e.withholding) }),
    { rate: -1, count: 0, base: 0, vat: 0, withholding: 0 },
  )
  total.count = rows.length
  return { rates, total, docs: rows.length, receipts: rows.filter((r) => isReceipt(r.inv)).length, returns: rows.filter((r) => isReturn(r.inv)).length }
}

export function vatReport(rows: Row[]): VatReport {
  const tl = rows.filter(isTry)
  const out = vatSide(tl.filter((r) => r.direction === 'out'))
  const inn = vatSide(tl.filter((r) => r.direction === 'in'))
  const withheldBySales = out.total.withholding
  const outputDue = round2(out.total.vat - withheldBySales)
  return {
    out,
    in: inn,
    withheldBySales,
    outputDue,
    kdv2: inn.total.withholding,
    net: round2(outputDue - inn.total.vat),
    foreign: rows.length - tl.length,
  }
}

// ---------------------------------------------------------------- Ba / Bs

export interface BaBsRow {
  id: string
  name?: string
  count: number
  /** KDV hariç toplam */
  base: number
  rowKeys: string[]
}

export interface BaBsReport {
  limit: number
  /** Form Ba: alışlar */
  ba: BaBsRow[]
  /** Form Bs: satışlar */
  bs: BaBsRow[]
  /** Sınırın altında kalan karşı taraflar (bilgi için) */
  baBelow: BaBsRow[]
  bsBelow: BaBsRow[]
  /** Karşı taraf numarası okunamayan belgeler */
  missingId: number
  foreign: number
  /** Hesaba katılmayan yazar kasa fişleri */
  receiptsSkipped: number
}

function groupByParty(rows: Row[], db: Db): BaBsRow[] {
  const m = new Map<string, BaBsRow>()
  for (const r of rows) {
    const id = r.counterparty.id
    let e = m.get(id)
    if (!e) m.set(id, (e = { id, name: db.settings.parties[id]?.name || r.counterparty.name, count: 0, base: 0, rowKeys: [] }))
    e.count++
    e.base = round2(e.base + r.base)
    e.rowKeys.push(r.key)
    e.name ??= r.counterparty.name
  }
  return [...m.values()].sort((a, b) => b.base - a.base || a.id.localeCompare(b.id))
}

/**
 * Ba (alış) ve Bs (satış) listeleri: aynı kişi/kurumla aylık KDV hariç toplamı sınırı aşanlar.
 * Yazar kasa fişleri varsayılan olarak dahil edilmez.
 */
export function babsReport(rows: Row[], db: Db, opts: { includeReceipts?: boolean } = {}): BaBsReport {
  const limit = babsLimitOf(db)
  const receipts = rows.filter((r) => isReceipt(r.inv))
  const usable = rows.filter((r) => (opts.includeReceipts || !isReceipt(r.inv)) && isTry(r))
  const withId = usable.filter((r) => r.counterparty.id)
  const split = (dir: 'in' | 'out') => {
    const all = groupByParty(
      withId.filter((r) => r.direction === dir),
      db,
    )
    return { above: all.filter((e) => e.base >= limit), below: all.filter((e) => e.base < limit) }
  }
  const ba = split('in')
  const bs = split('out')
  return {
    limit,
    ba: ba.above,
    bs: bs.above,
    baBelow: ba.below,
    bsBelow: bs.below,
    missingId: usable.length - withId.length,
    foreign: rows.filter((r) => !isTry(r)).length,
    receiptsSkipped: opts.includeReceipts ? 0 : receipts.length,
  }
}

// ---------------------------------------------------------------- Numara boşlukları

export interface SeriesGap {
  /** Seri + yıl, ör. "ABC2026" */
  series: string
  first: string
  last: string
  count: number
  missing: string[]
  missingCount: number
}

/**
 * Mükellefin kendi kestiği (satış) faturalarında seri numarası boşlukları. GİB numarası 3 karakter seri + yıl + 9 hane sıra.
 * Boşluk, iptal edilmiş ya da uygulamaya henüz aktarılmamış faturayı gösterebilir.
 */
export function invoiceNumberGaps(rows: Row[], maxListed = 50): SeriesGap[] {
  const series = new Map<string, Map<number, string>>()
  for (const r of rows) {
    if (r.direction !== 'out' || isReceipt(r.inv) || !isStandardInvoiceNo(r.inv.no)) continue
    const key = r.inv.no.slice(0, 7)
    const seq = Number(r.inv.no.slice(7))
    let m = series.get(key)
    if (!m) series.set(key, (m = new Map()))
    m.set(seq, r.inv.no)
  }
  const out: SeriesGap[] = []
  for (const [key, m] of series) {
    const seqs = [...m.keys()].sort((a, b) => a - b)
    const missing: string[] = []
    let missingCount = 0
    for (let i = 1; i < seqs.length; i++) {
      for (let n = seqs[i - 1] + 1; n < seqs[i]; n++) {
        missingCount++
        if (missing.length < maxListed) missing.push(key + String(n).padStart(9, '0'))
      }
    }
    out.push({ series: key, first: m.get(seqs[0])!, last: m.get(seqs[seqs.length - 1])!, count: seqs.length, missing, missingCount })
  }
  return out.sort((a, b) => b.missingCount - a.missingCount || a.series.localeCompare(b.series))
}

// ---------------------------------------------------------------- Dönem kontrol listesi

export interface PeriodChecklist {
  total: number
  done: number
  waiting: number
  ask: number
  uncategorized: number
  warnings: number
  unreviewedReceipts: number
  /** Onay bekleyen araç satış sözleşmeleri (fotoğraftan okunan) */
  unreviewedContracts: number
  foreign: number
}

export function periodChecklist(rows: Row[]): PeriodChecklist {
  return {
    total: rows.length,
    done: rows.filter((r) => r.status === 'done').length,
    waiting: rows.filter((r) => r.status === 'new' || r.status === 'checked').length,
    ask: rows.filter((r) => r.status === 'ask').length,
    uncategorized: rows.filter((r) => r.categoryId === null).length,
    warnings: rows.filter((r) => r.inv.issues.some((i) => i.level === 'warn')).length,
    unreviewedReceipts: rows.filter((r) => isReceipt(r.inv) && !r.inv.receipt?.reviewed).length,
    unreviewedContracts: rows.filter((r) => isVehicle(r.inv) && !r.inv.vehicle?.reviewed).length,
    foreign: rows.filter((r) => !isTry(r)).length,
  }
}

// ---------------------------------------------------------------- Excel

export interface ReportPayload {
  title: string
  clientName: string
  clientIds: string[]
  period: string
  periodLabel: string
  generatedAt: string
  checklist: PeriodChecklist
  vat: VatReport
  babs: BaBsReport
  gaps: SeriesGap[]
}
