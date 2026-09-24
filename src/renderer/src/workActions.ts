// Belge iş akışı değişiklikleri (durum, dönem, soru, kategori, mükellef ataması, dönem kapatma).
// Hepsi Db -> Db saf dönüşümlerdir; store.update ile uygulanır.

import type { Row } from '../../core/report'
import type { ClientWork, Db } from '../../core/types'
import { withWork } from '../../core/work'

/**
 * Satırların iş kaydını günceller. Kapatılmış dönemdeki satırlara dokunulmaz
 * (force: geç gelen belgeyi açık döneme taşımak için).
 */
export function patchRows(db: Db, rows: Row[], patch: Partial<ClientWork>, opts: { force?: boolean } = {}): Db {
  const targets = new Map<string, (string | undefined)[]>()
  for (const r of rows) {
    if (r.locked && !opts.force) continue
    const list = targets.get(r.inv.key) ?? []
    list.push(r.clientId)
    targets.set(r.inv.key, list)
  }
  if (!targets.size) return db
  const now = new Date()
  return {
    ...db,
    invoices: db.invoices.map((inv) => {
      const clients = targets.get(inv.key)
      if (!clients) return inv
      let next = inv
      for (const c of clients) next = withWork(next, c, patch, now)
      // Eski sürümlerde kategori faturanın kendisinde tutuluyordu; yeni seçim onu geçersiz kılar.
      if ('categoryId' in patch && next.categoryId !== undefined) next = { ...next, categoryId: undefined }
      return next
    }),
  }
}

/** Belgeleri bir mükellefe atar (fişler ve VKN/TCKN'si hiçbir mükellefle eşleşmeyen faturalar için geçerlidir). */
export function assignClient(db: Db, invKeys: Iterable<string>, clientId: string | undefined): Db {
  const keys = new Set(invKeys)
  return { ...db, invoices: db.invoices.map((inv) => (keys.has(inv.key) ? { ...inv, clientId } : inv)) }
}

export function setPeriodClosed(db: Db, clientId: string, period: string, closed: boolean): Db {
  return {
    ...db,
    settings: {
      ...db.settings,
      clients: db.settings.clients.map((c) => {
        if (c.id !== clientId) return c
        const next = { ...c.closed }
        if (closed) next[period] = new Date().toISOString()
        else delete next[period]
        return { ...c, closed: next }
      }),
    },
  }
}
