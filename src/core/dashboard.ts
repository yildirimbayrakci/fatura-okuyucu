// Dönem panosu ve kenar çubuğundaki mükellef listesi: seçilen dönemde mükellef başına iş durumu.

import { awaitsReview } from './docTypes'
import type { Row } from './report'
import type { Client } from './types'
import { addMonths, isClosed } from './work'

/** Dönem seçimi: 'all' | 'none' (tarihsiz) | 'YYYY' | 'YYYY-MM'. Satırın kayıt dönemi bu seçime giriyor mu? */
export function inPeriod(rowPeriod: string, period: string): boolean {
  if (period === 'all') return true
  if (period === 'none') return !rowPeriod
  return !!rowPeriod && (rowPeriod === period || rowPeriod.startsWith(`${period}-`))
}

export const isMonthPeriod = (p: string) => /^\d{4}-\d{2}$/.test(p)

/** Dönem okları: ayda bir ay, yılda bir yıl; diğerlerinde değişmez. */
export function shiftPeriod(period: string, n: number): string {
  if (isMonthPeriod(period)) return addMonths(period, n)
  if (/^\d{4}$/.test(period)) return String(Number(period) + n)
  return period
}

/** Bir önceki ay (mali müşavir Eylül'de Ağustos'u işler). */
export function previousMonth(now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export interface ClientPeriodStat {
  total: number
  done: number
  /** Yeni + kontrol edildi */
  waiting: number
  ask: number
  /** Onay bekleyen fiş / araç sözleşmesi */
  review: number
  warnings: number
  uncategorized: number
  /** Ay seçiliyse ve kapatıldıysa */
  closed: boolean
}

export function emptyStat(): ClientPeriodStat {
  return { total: 0, done: 0, waiting: 0, ask: 0, review: 0, warnings: 0, uncategorized: 0, closed: false }
}

/** Açık iş: işlenmemiş belge sayısı. */
export const openCount = (s: ClientPeriodStat) => s.total - s.done

export interface PeriodOverview {
  /** Mükellef id -> dönem durumu (belgesi olmayanlar da var) */
  byClient: Map<string, ClientPeriodStat>
  /** Dönemdeki atanmamış belgeler */
  unassigned: number
}

/** "Hariç" belgeler sayılmaz. */
export function periodOverview(rows: Row[], clients: Client[], period: string): PeriodOverview {
  const byClient = new Map<string, ClientPeriodStat>()
  for (const c of clients) byClient.set(c.id, { ...emptyStat(), closed: isMonthPeriod(period) && isClosed(c, period) })
  let unassigned = 0
  for (const r of rows) {
    if (r.status === 'excluded' || !inPeriod(r.period, period)) continue
    if (!r.clientId) {
      unassigned++
      continue
    }
    const s = byClient.get(r.clientId)
    if (!s) continue
    s.total++
    if (r.status === 'done') s.done++
    else if (r.status === 'ask') s.ask++
    else s.waiting++
    if (awaitsReview(r.inv)) s.review++
    if (r.late || r.inv.issues.some((i) => i.level === 'warn')) s.warnings++
    if (r.categoryId === null) s.uncategorized++
  }
  return { byClient, unassigned }
}

/** Panodaki sıra: açık işi çok olan önce, sonra soru, sonra ad. */
export function sortByWork(clients: Client[], byClient: Map<string, ClientPeriodStat>): Client[] {
  return [...clients].sort((a, b) => {
    const sa = byClient.get(a.id) ?? emptyStat()
    const sb = byClient.get(b.id) ?? emptyStat()
    return openCount(sb) - openCount(sa) || sb.ask - sa.ask || sb.total - sa.total || a.name.localeCompare(b.name, 'tr')
  })
}
