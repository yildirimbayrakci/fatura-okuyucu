// Listeleme ve Excel için zenginleştirme ve özetler.

import { assignClients, classify, clientIndex, type CategorySource } from './categorize'
import { round2 } from './money'
import type { Db, Direction, DocStatus, Invoice, Party } from './types'
import { isClosed, periodOf, statusOf, UNASSIGNED, workOf } from './work'

/** Listede bir satır: bir belgenin bir mükellef açısından görünümü (iki mükellef arasındaki fatura iki satırdır). */
export interface Row {
  /** Tekil satır anahtarı: fatura anahtarı + mükellef. */
  key: string
  inv: Invoice
  direction: Direction
  clientId?: string
  counterparty: Party
  categoryId: string | null
  categoryName: string
  categorySource: CategorySource
  matchedKeyword?: string
  /** Kategori mükellefe özel bir kuraldan geldi. */
  clientRule?: boolean
  /** KDV matrahları toplamı */
  base: number
  /** KDV toplamı */
  vat: number
  /** Kayıt dönemi (YYYY-MM) */
  period: string
  status: DocStatus
  question?: string
  /** Dönem kapatıldı (beyan edildi): değişiklik yapılamaz. */
  locked: boolean
  /** Dönem kapatıldıktan sonra içe aktarıldı (geç gelen belge). */
  late: boolean
}

export const UNCATEGORIZED = 'Kategorisiz'

/** e-belgelerden (PDF/XML) bilinen unvanlar: VKN -> unvan. */
export function knownPartyNames(db: Db): Map<string, string> {
  const m = new Map<string, string>()
  for (const inv of db.invoices) {
    if (inv.source.kind === 'photo') continue
    for (const p of [inv.seller, inv.buyer]) if (p.id && p.name && !m.has(p.id)) m.set(p.id, p.name)
  }
  return m
}

export function rowKey(invKey: string, clientId?: string): string {
  return `${invKey}|${clientId ?? UNASSIGNED}`
}

/** Satır anahtarından fatura anahtarı (fatura anahtarı da "|" içerebilir). */
export function invKeyOfRow(key: string): string {
  const i = key.lastIndexOf('|')
  return i < 0 ? key : key.slice(0, i)
}

/**
 * Satırı anahtarıyla bulur; belge başka mükellefe atanıp anahtarı değiştiyse aynı faturanın satırına düşer
 * (açık çekmece ya da işleme modu kaybolmasın).
 */
export function findRow(rows: Row[], key: string): Row | undefined {
  const invKey = invKeyOfRow(key)
  return rows.find((r) => r.key === key) ?? rows.find((r) => r.inv.key === invKey)
}

export function buildRows(db: Db): Row[] {
  const ix = clientIndex(db.settings.clients)
  const clients = new Map(db.settings.clients.map((c) => [c.id, c]))
  const names = new Map(db.categories.map((c) => [c.id, c.name]))
  const known = knownPartyNames(db)
  const rows: Row[] = []
  for (const inv of db.invoices) {
    const base = round2(inv.vat.reduce((s, v) => s + v.base, 0))
    const vat = round2(inv.vat.reduce((s, v) => s + v.amount, 0))
    for (const a of assignClients(inv, ix)) {
      const client = a.clientId ? clients.get(a.clientId) : undefined
      const c = classify(inv, db, a, known, client)
      const period = periodOf(inv, a.clientId)
      const closedAt = client?.closed?.[period]
      rows.push({
        key: rowKey(inv.key, a.clientId),
        inv,
        ...c,
        categoryName: (c.categoryId && names.get(c.categoryId)) || UNCATEGORIZED,
        base,
        vat,
        period,
        status: statusOf(inv, a.clientId),
        question: workOf(inv, a.clientId).question,
        locked: isClosed(client, period),
        late: !!closedAt && inv.source.importedAt > closedAt,
      })
    }
  }
  return rows
}

export interface Totals {
  count: number
  base: number
  vat: number
  taxInclusive: number
  withholding: number
  payable: number
}

export function emptyTotals(): Totals {
  return { count: 0, base: 0, vat: 0, taxInclusive: 0, withholding: 0, payable: 0 }
}

export function addToTotals(t: Totals, r: Row): Totals {
  t.count += 1
  t.base = round2(t.base + r.base)
  t.vat = round2(t.vat + r.vat)
  t.taxInclusive = round2(t.taxInclusive + r.inv.taxInclusive)
  t.withholding = round2(t.withholding + (r.inv.withholding ?? 0))
  t.payable = round2(t.payable + r.inv.payable)
  return t
}

export function totalsOf(rows: Row[]): Totals {
  return rows.reduce(addToTotals, emptyTotals())
}

export const DIRECTION_LABEL: Record<Direction, string> = {
  in: 'Alış (Gelen)',
  out: 'Satış (Giden)',
  unknown: 'Yönü Belirsiz',
}

export function isReturn(inv: Invoice): boolean {
  return /IADE/.test(inv.type ?? '')
}

export interface CategorySummaryRow extends Totals {
  direction: Direction
  category: string
  currency: string
}

/**
 * Yön + kategori (+ döviz) bazında toplamlar.
 * İade faturaları karıştırılmaması için ayrı bir satırda ("İade Faturaları") toplanır.
 */
export function summarizeByCategory(rows: Row[], categoryOrder: string[] = []): CategorySummaryRow[] {
  const map = new Map<string, CategorySummaryRow>()
  for (const r of rows) {
    const category = isReturn(r.inv) ? 'İade Faturaları' : r.categoryName
    const key = `${r.direction}|${category}|${r.inv.currency}`
    let row = map.get(key)
    if (!row) map.set(key, (row = { direction: r.direction, category, currency: r.inv.currency, ...emptyTotals() }))
    addToTotals(row, r)
  }
  const dirOrder: Direction[] = ['in', 'out', 'unknown']
  const catRank = (name: string) => {
    if (name === UNCATEGORIZED) return 10_000
    if (name === 'İade Faturaları') return 10_001
    const i = categoryOrder.indexOf(name)
    return i < 0 ? 5_000 : i
  }
  return [...map.values()].sort(
    (a, b) =>
      dirOrder.indexOf(a.direction) - dirOrder.indexOf(b.direction) ||
      catRank(a.category) - catRank(b.category) ||
      a.category.localeCompare(b.category, 'tr') ||
      a.currency.localeCompare(b.currency),
  )
}

export interface VatSummaryRow {
  direction: Direction
  rate: number
  currency: string
  count: number
  base: number
  vat: number
}

export function summarizeVat(rows: Row[]): VatSummaryRow[] {
  const map = new Map<string, VatSummaryRow>()
  for (const r of rows) {
    for (const v of r.inv.vat) {
      const key = `${r.direction}|${v.rate}|${r.inv.currency}`
      let row = map.get(key)
      if (!row) map.set(key, (row = { direction: r.direction, rate: v.rate, currency: r.inv.currency, count: 0, base: 0, vat: 0 }))
      row.count += 1
      row.base = round2(row.base + v.base)
      row.vat = round2(row.vat + v.amount)
    }
  }
  const dirOrder: Direction[] = ['in', 'out', 'unknown']
  return [...map.values()].sort(
    (a, b) => dirOrder.indexOf(a.direction) - dirOrder.indexOf(b.direction) || b.rate - a.rate || a.currency.localeCompare(b.currency),
  )
}

/**
 * Hiçbir mükellefle eşleşmeyen faturalarda en sık geçen kimlikler: mükellef olarak eklenmeye aday.
 * En az iki farklı karşı tarafla işlem görmüş kimlikler önerilir (tek seferlik satıcılar değil).
 */
export function suggestClients(db: Db, limit = 3): { id: string; name?: string; count: number }[] {
  const ix = clientIndex(db.settings.clients)
  const counts = new Map<string, { id: string; name?: string; count: number; counterparties: Set<string> }>()
  const add = (p: Party, other: Party) => {
    if (!p.id || ix.byTaxId.has(p.id)) return
    let e = counts.get(p.id)
    if (!e) counts.set(p.id, (e = { id: p.id, name: p.name, count: 0, counterparties: new Set() }))
    e.count += 1
    e.name ??= p.name
    e.counterparties.add(other.id)
  }
  for (const inv of db.invoices) {
    if (inv.scenario === 'OKCFIS') continue
    if (ix.byTaxId.has(inv.seller.id) || ix.byTaxId.has(inv.buyer.id)) continue
    add(inv.seller, inv.buyer)
    add(inv.buyer, inv.seller)
  }
  return [...counts.values()]
    .filter((e) => e.counterparties.size >= 2)
    .sort((a, b) => b.counterparties.size - a.counterparties.size || b.count - a.count)
    .slice(0, limit)
    .map(({ id, name, count }) => ({ id, name, count }))
}
