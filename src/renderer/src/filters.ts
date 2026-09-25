// Belge listesi filtreleri (mükellef ağacı, sekmeler ve filtre çubuğu aynı durumu paylaşır).

import { awaitsReview, docKind, type DocKind } from '../../core/docTypes'
import type { Row } from '../../core/report'
import { foldTr } from '../../core/text'
import type { Client, Direction, DocStatus } from '../../core/types'

export interface InvoiceFilters {
  /** 'all' | 'none' (atanmamış) | mükellef id */
  client: string
  /** 'all' | 'none' (tarihsiz) | 'YYYY' | 'YYYY-MM' (kayıt dönemi) */
  period: string
  /** 'all': "Hariç" dışındaki tüm durumlar */
  status: 'all' | DocStatus
  direction: 'all' | Direction
  docType: 'all' | DocKind
  category: string
  search: string
  onlyIssues: boolean
  onlyUnreviewed: boolean
  /** "Son yükleme": yalnız bu içe aktarma partisinin belgeleri (parti kimliği) */
  batch: string | null
}

export const DEFAULT_FILTERS: InvoiceFilters = {
  client: 'all',
  period: 'all',
  status: 'all',
  direction: 'all',
  docType: 'all',
  category: 'all',
  search: '',
  onlyIssues: false,
  onlyUnreviewed: false,
  batch: null,
}

/** Fotoğraftan okunmuş, onay bekleyen fiş / araç satış sözleşmesi. */
export const needsReview = (r: Row) => awaitsReview(r.inv)

export function matchesPeriod(r: Row, period: string): boolean {
  if (period === 'all') return true
  if (period === 'none') return !r.period
  return !!r.period && (r.period === period || r.period.startsWith(`${period}-`))
}

export function matchesClient(r: Row, client: string): boolean {
  return client === 'all' || (client === 'none' ? !r.clientId : r.clientId === client)
}

/** Mükellef araması (Mükellefler sayfası, kenar çubuğu): unvanın kelimeleri ya da VKN/TCKN'nin bir parçası. */
export function clientMatches(c: Client, query: string): boolean {
  const q = foldTr(query)
  if (!q) return true
  const hay = foldTr(`${c.name} ${c.taxIds.join(' ')} ${c.note ?? ''}`)
  return q.split(' ').every((w) => hay.includes(w))
}

/** Satır filtreye uyuyor mu? skipStatus: durum sekmelerinin sayıları için durum dışındaki filtreler. */
export function rowMatches(r: Row, f: InvoiceFilters, skipStatus = false): boolean {
  if (!matchesClient(r, f.client)) return false
  if (!matchesPeriod(r, f.period)) return false
  if (!skipStatus && (f.status === 'all' ? r.status === 'excluded' : r.status !== f.status)) return false
  if (f.direction !== 'all' && r.direction !== f.direction) return false
  if (f.docType !== 'all' && docKind(r.inv) !== f.docType) return false
  if (f.onlyUnreviewed && !needsReview(r)) return false
  if (f.category === 'none' ? r.categoryId !== null : f.category !== 'all' && r.categoryId !== f.category) return false
  if (f.onlyIssues && !r.inv.issues.some((i) => i.level === 'warn') && !r.late) return false
  if (f.search) {
    const q = foldTr(f.search)
    const hay = foldTr(
      [r.inv.no, r.counterparty.name, r.counterparty.id, r.inv.itemsText, r.inv.ettn, r.categoryName, r.inv.note, r.question, r.inv.source.fileName].join(' '),
    )
    if (!q.split(' ').every((w) => hay.includes(w))) return false
  }
  return true
}
