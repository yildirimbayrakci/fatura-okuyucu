// İçe aktarma partileri ("Son yükleme"): kullanıcı bir seferde yüklediği belgeleri listede kaybetmesin diye her içe aktarmanın
// getirdiği belge anahtarları tutulur (yalnız bu oturumda, bellekte). Telefondan / portaldan art arda gelenler tek partide toplanır.

import type { Row } from './report'

export type BatchOrigin = 'manual' | 'phone' | 'portal' | 'inbox'

export interface ImportBatch {
  id: string
  startedAt: number
  updatedAt: number
  /** Kullanıcının seçtiği mükellef (fişler ve eşleşmeyen belgeler buna atanır) */
  clientId?: string
  origin: BatchOrigin
  files: number
  /** Bu yüklemenin getirdiği belgelerin anahtarları (zaten kayıtlı olanlar dahil) */
  keys: string[]
  /** Yüklemeden önce veritabanında olmayanlar */
  newKeys: string[]
  /** Okunamayan ya da belge çıkmayan dosyalar: ad ve neden */
  problems: { fileName: string; msg: string }[]
}

/** Telefondan / portaldan gelenler bu süre içinde aynı partiye eklenir. */
export const QUIET_MERGE_MS = 15 * 60 * 1000
const MAX_BATCHES = 10

/** Yeni partiyi listeye ekler (en yeni başta). Aynı kaynak + mükellef, kısa süre içinde: öncekiyle birleşir. */
export function addBatch(list: ImportBatch[], b: ImportBatch): ImportBatch[] {
  const last = list[0]
  if (last && b.origin !== 'manual' && last.origin === b.origin && last.clientId === b.clientId && b.startedAt - last.updatedAt <= QUIET_MERGE_MS) {
    const merged: ImportBatch = {
      ...last,
      updatedAt: b.updatedAt,
      files: last.files + b.files,
      keys: [...new Set([...last.keys, ...b.keys])],
      newKeys: [...new Set([...last.newKeys, ...b.newKeys])],
      problems: [...last.problems, ...b.problems],
    }
    return [merged, ...list.slice(1)]
  }
  return [b, ...list].slice(0, MAX_BATCHES)
}

export interface BatchSummary {
  /** Partideki belge sayısı */
  docs: number
  fresh: number
  existing: number
  /** Seçilen mükellefe düşmeyen belgeler (VKN'si başka mükellefin ya da atanmamış) */
  elsewhere: number
}

export function summarizeBatch(b: ImportBatch, rows: Row[]): BatchSummary {
  const keys = new Set(b.keys)
  const fresh = b.newKeys.filter((k) => keys.has(k)).length
  let elsewhere = 0
  if (b.clientId) {
    const mine = new Set(rows.filter((r) => keys.has(r.inv.key) && r.clientId === b.clientId).map((r) => r.inv.key))
    elsewhere = b.keys.filter((k) => !mine.has(k)).length
  }
  return { docs: b.keys.length, fresh, existing: b.keys.length - fresh, elsewhere }
}
