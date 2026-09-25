// Mükellef bazında iş akışı: durum, kayıt dönemi, soru ve dönem kapatma.

import { isReviewed } from './docTypes'
import type { Client, ClientWork, DocStatus, Invoice } from './types'

/** Atanmamış belgenin iş kaydı anahtarı. */
export const UNASSIGNED = '_'

export const STATUS_ORDER: DocStatus[] = ['new', 'checked', 'ask', 'done', 'excluded']

export const STATUS_LABEL: Record<DocStatus, string> = {
  new: 'Yeni',
  checked: 'Kontrol edildi',
  ask: 'Sorulacak',
  done: 'İşlendi',
  excluded: 'Hariç',
}

/**
 * Belgenin bu mükellef açısından iş kaydı. Mükellefe özel kayıt yoksa atanmamışken girilen kayıt geçerlidir
 * (belge sonradan bir mükellefe bağlanınca durum/soru kaybolmasın).
 */
export function workOf(inv: Invoice, clientId?: string): ClientWork {
  const w = inv.work
  if (!w) return {}
  return (clientId && w[clientId]) || w[UNASSIGNED] || {}
}

/** İş kaydını günceller (yeni fatura nesnesi döner). */
export function withWork(inv: Invoice, clientId: string | undefined, patch: Partial<ClientWork>, now = new Date()): Invoice {
  const key = clientId ?? UNASSIGNED
  const next: ClientWork = { ...workOf(inv, clientId), ...patch }
  if (patch.status !== undefined) next.statusAt = now.toISOString()
  if (next.status !== 'ask') delete next.question
  for (const k of Object.keys(next) as (keyof ClientWork)[]) if (next[k] === undefined) delete next[k]
  return { ...inv, work: { ...inv.work, [key]: next } }
}

/** Belge tarihinin ayı (YYYY-MM). */
export function docMonth(inv: Invoice): string {
  return inv.date.slice(0, 7)
}

export function periodOf(inv: Invoice, clientId?: string): string {
  return workOf(inv, clientId).period || docMonth(inv)
}

export function statusOf(inv: Invoice, clientId?: string): DocStatus {
  // Onaylanmış fiş / sözleşme, durum elle değiştirilmediyse "kontrol edildi" sayılır.
  return workOf(inv, clientId).status ?? (isReviewed(inv) ? 'checked' : 'new')
}

export function isClosed(client: Client | undefined, period: string): boolean {
  return !!client?.closed?.[period]
}

/** YYYY-MM ayına n ay ekler. */
export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number)
  const t = y * 12 + (m - 1) + n
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`
}

/** Verilen aydan (dahil) sonraki ilk kapatılmamış dönem. */
export function nextOpenPeriod(client: Client | undefined, from: string): string {
  let p = from
  for (let i = 0; i < 120 && isClosed(client, p); i++) p = addMonths(p, 1)
  return p
}
