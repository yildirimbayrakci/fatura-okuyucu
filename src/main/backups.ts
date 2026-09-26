// Otomatik yedekler: veritabanının sıkıştırılmış kopyası (aphos-YYYY-MM-DD_SSDD.sqlite.gz), Aphos\Yedekler\Otomatik altında.
// Her gün ilk açılışta bir yedek alınır; son 7 gün, 4 hafta ve 6 ayın en yenisi tutulur, gerisi silinir.
// Belge dosyaları (PDF, fotoğraf) bu yedeğe dahil değildir; yalnız veritabanı.

import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createGzip } from 'node:zlib'
import { backup } from 'node:sqlite'
import type { BackupEntry } from '../shared/api'
import { SqliteStore } from './sqliteStore'
import { fileStamp, type Storage } from './store'

const NAME = /^aphos-(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})\.sqlite\.gz$/
const KEEP = { days: 7, weeks: 4, months: 6 }

function dateOf(name: string): Date | undefined {
  const m = NAME.exec(name)
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : undefined
}

/** Pazartesi başlangıçlı haftanın ilk günü (yerel), hafta anahtarı olarak. */
function weekKey(d: Date): string {
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7))
  return monday.toDateString()
}

/**
 * Tutulacak yedekler: yedeği olan son 7 günün, son 4 haftanın ve son 6 ayın her birinden en yenisi.
 * (Takvim penceresi değil: program haftalarca açılmasa da eski yedekler hemen silinmez.)
 */
export function backupsToKeep(names: string[]): Set<string> {
  const dated = names
    .map((name) => ({ name, date: dateOf(name) }))
    .filter((b): b is { name: string; date: Date } => !!b.date)
    .sort((a, b) => b.date.getTime() - a.date.getTime())
  const keep = new Set<string>()
  const pick = (keyOf: (d: Date) => string, limit: number) => {
    const seen = new Set<string>()
    for (const b of dated) {
      const k = keyOf(b.date)
      if (seen.has(k)) continue
      seen.add(k)
      if (seen.size > limit) break
      keep.add(b.name)
    }
  }
  pick((d) => d.toDateString(), KEEP.days)
  pick(weekKey, KEEP.weeks)
  pick((d) => `${d.getFullYear()}-${d.getMonth()}`, KEEP.months)
  return keep
}

export async function listBackups(folder: string): Promise<BackupEntry[]> {
  const names = await readdir(folder).catch(() => [] as string[])
  const out: BackupEntry[] = []
  for (const name of names) {
    const date = dateOf(name)
    if (!date) continue
    const s = await stat(join(folder, name)).catch(() => undefined)
    if (s) out.push({ name, at: date.toISOString(), size: s.size })
  }
  return out.sort((a, b) => b.at.localeCompare(a.at))
}

/** Bugün (yerel) alınmış yedek var mı. */
export async function hasBackupToday(folder: string, now = new Date()): Promise<boolean> {
  return (await listBackups(folder)).some((b) => new Date(b.at).toDateString() === now.toDateString())
}

/**
 * Yedek alır: önce hızlı bütünlük denetimi (bozuk veritabanı yedeklenip iyi yedeklerin yerini almasın), sonra node:sqlite backup
 * (çalışırken tutarlı kopya), gzip ve eski yedeklerin ayıklanması.
 */
export async function createBackup(store: SqliteStore, folder: string, now = new Date()): Promise<BackupEntry> {
  const check = store.quickCheck()
  if (check !== 'ok') throw new Error(`Veritabanı denetimi başarısız, yedek alınmadı: ${check}`)
  await mkdir(folder, { recursive: true })
  // Yarım kalmış eski denemeler
  for (const name of await readdir(folder)) if (/^aphos-.*\.(tmp|part)$/.test(name)) await rm(join(folder, name), { force: true })
  const name = `aphos-${fileStamp(now)}.sqlite.gz`
  const tmp = join(folder, `${name}.tmp`)
  const part = join(folder, `${name}.part`)
  try {
    await backup(store.connection, tmp)
    await pipeline(createReadStream(tmp), createGzip(), createWriteStream(part))
    await rename(part, join(folder, name))
  } finally {
    await rm(tmp, { force: true })
    await rm(part, { force: true })
  }
  await pruneBackups(folder)
  const s = await stat(join(folder, name))
  store.setMeta('lastBackup', name)
  return { name, at: now.toISOString(), size: s.size }
}

export async function pruneBackups(folder: string): Promise<string[]> {
  const names = (await readdir(folder).catch(() => [] as string[])).filter((n) => NAME.test(n))
  const keep = backupsToKeep(names)
  const removed = names.filter((n) => !keep.has(n))
  for (const n of removed) await rm(join(folder, n), { force: true })
  return removed
}

/** Kayıtlarla karışmadan (sırada) hemen yedek alır. */
export function backupNow(storage: Storage, folder: string): Promise<BackupEntry> {
  return storage.runExclusive(() => {
    const store = storage.sqlite
    if (!store) throw new Error('Veritabanı açık değil; yedek alınamadı')
    return createBackup(store, folder)
  })
}

/**
 * Otomatik yedeği geri yükler: açar, denetler; mevcut veritabanının güvenlik yedeği alınır (açılabiliyorsa), sonra dosya değiştirilir.
 * Mevcut dosya ayrıca `aphos.sqlite.onceki-<tarih>` olarak kalır.
 */
export function restoreBackup(storage: Storage, folder: string, name: string): Promise<void> {
  if (!NAME.test(name) || basename(name) !== name) return Promise.reject(new Error('Geçersiz yedek adı'))
  return storage.runExclusive(async () => {
    const prepared = `${storage.sqlitePath}.geri-yukleme`
    await rm(prepared, { force: true })
    try {
      await pipeline(createReadStream(join(folder, name)), createGunzip(), createWriteStream(prepared))
      const probe = new SqliteStore(prepared)
      try {
        const check = probe.quickCheck()
        if (check !== 'ok') throw new Error(`Yedek dosyası bozuk: ${check}`)
        if (!probe.initialized) throw new Error('Yedek dosyasında veri yok')
      } finally {
        probe.close()
      }
      const current = storage.sqlite
      if (current) await createBackup(current, folder).catch((err) => console.error('Geri yükleme öncesi yedek alınamadı', err))
      await storage.swapDatabaseFile(prepared)
    } finally {
      for (const ext of ['', '-wal', '-shm']) await rm(prepared + ext, { force: true })
    }
  })
}
