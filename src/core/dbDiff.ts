// Kayıt farkı: renderer son kaydedilen durumla yenisini nesne kimliğine göre karşılaştırır, ana süreç yalnız değişenleri yazar.
// Durum değişmezdir (her güncelleme yeni nesne üretir, değişmeyen belgeler aynı nesne kalır); bu yüzden kimlik karşılaştırması yeter.

import type { Category, Client, Db, Invoice, PartyInfo, Settings } from './types'

/** Mükellefler ve cariler dışındaki ayarlar (tek kayıt olarak tutulur). */
export type BaseSettings = Omit<Settings, 'clients' | 'parties'>

export interface DbChanges {
  /** Eklenen ya da değişen belgeler. */
  upsert: Invoice[]
  /** Silinen belgelerin anahtarları. */
  remove: string[]
  /** Değiştiyse mükelleflerin tamamı. */
  clients?: Client[]
  /** Değiştiyse kategorilerin tamamı. */
  categories?: Category[]
  /** Değiştiyse carilerin tamamı. */
  parties?: Record<string, PartyInfo>
  /** Değiştiyse diğer ayarlar. */
  settings?: BaseSettings
}

export function baseSettings(s: Settings): BaseSettings {
  const { clients: _clients, parties: _parties, ...rest } = s
  return rest
}

export function isEmptyChanges(c: DbChanges): boolean {
  return !c.upsert.length && !c.remove.length && !c.clients && !c.categories && !c.parties && !c.settings
}

export function diffDb(prev: Db, next: Db): DbChanges {
  const changes: DbChanges = { upsert: [], remove: [] }
  if (prev.invoices !== next.invoices) {
    const before = new Map(prev.invoices.map((i) => [i.key, i]))
    const seen = new Set<string>()
    for (const inv of next.invoices) {
      seen.add(inv.key)
      if (before.get(inv.key) !== inv) changes.upsert.push(inv)
    }
    for (const key of before.keys()) if (!seen.has(key)) changes.remove.push(key)
  }
  if (prev.categories !== next.categories) changes.categories = next.categories
  if (prev.settings !== next.settings) {
    if (prev.settings.clients !== next.settings.clients) changes.clients = next.settings.clients
    if (prev.settings.parties !== next.settings.parties) changes.parties = next.settings.parties
    changes.settings = baseSettings(next.settings)
  }
  return changes
}

/**
 * Belgeleri anahtara göre tekilleştirir: ilk görüldüğü sırada, son okunan içerikle (veritabanındaki "anahtar başına bir kayıt" ile aynı).
 */
export function dedupeInvoices(invoices: Invoice[]): Invoice[] {
  const byKey = new Map<string, Invoice>()
  for (const inv of invoices) byKey.set(inv.key, inv)
  return byKey.size === invoices.length ? invoices : [...byKey.values()]
}

/** Farkı bir Db'ye uygular (JSON yedek kaydı ve testler). Yeni anahtarlı belgeler sona eklenir. */
export function applyChanges(db: Db, c: DbChanges): Db {
  let invoices = db.invoices
  if (c.upsert.length || c.remove.length) {
    const byKey = new Map(invoices.map((i) => [i.key, i]))
    for (const key of c.remove) byKey.delete(key)
    for (const inv of c.upsert) byKey.set(inv.key, inv)
    invoices = [...byKey.values()]
  }
  const settings =
    c.settings || c.clients || c.parties
      ? {
          ...(c.settings ?? baseSettings(db.settings)),
          clients: c.clients ?? db.settings.clients,
          parties: c.parties ?? db.settings.parties,
        }
      : db.settings
  return { ...db, invoices, categories: c.categories ?? db.categories, settings }
}
