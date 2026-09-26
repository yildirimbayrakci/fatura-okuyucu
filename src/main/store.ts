// Yerel veri deposu: %APPDATA%/Aphos/aphos.sqlite (SQLite). Electron'a bağlı değildir; yollar dışarıdan verilir (testler de kullanır).
// Eski JSON dosyası (fatura-veritabani.json) ilk açılışta veritabanına taşınır, doğrulanır ve ".tasindi-<tarih>" adıyla bırakılır.
// Taşıma doğrulanamazsa bu sürüm eski JSON dosyasıyla çalışmaya devam eder (yedek yol).
// Tüm yazmalar sıraya alınır (kayıt, tümünü değiştirme, geri yükleme birbirine karışmaz).

import { access, copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { applyChanges, isEmptyChanges, type DbChanges } from '../core/dbDiff'
import { normalizeDb } from '../core/db'
import type { Db } from '../core/types'
import type { StorageInfo } from '../shared/api'
import { SqliteStore } from './sqliteStore'

export const JSON_FILE = 'fatura-veritabani.json'
export const SQLITE_FILE = 'aphos.sqlite'

async function exists(p: string): Promise<boolean> {
  try {
    await access(p)
    return true
  } catch {
    return false
  }
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'))
}

/** Eski JSON dosyası: yoksa null; bozuksa .bak denenir, o da bozuksa hata. */
async function readLegacyJson(path: string): Promise<unknown | null> {
  try {
    return await readJson(path)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    try {
      return await readJson(path + '.bak')
    } catch {
      throw err
    }
  }
}

/** Yerel saatle YYYY-MM-DD_SSDD (dosya adları için). */
export function fileStamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`
}

/**
 * Program eskiden "Fatura Okuyucu" adıyla %APPDATA%/Fatura Okuyucu altına yazıyordu.
 * Yeni klasörde veri yoksa (ne veritabanı ne JSON) eskisi kopyalanır (eski dosyalar silinmez).
 */
export async function migrateLegacyData(dataDir: string, legacyDir: string): Promise<boolean> {
  const target = join(dataDir, JSON_FILE)
  if ((await exists(join(dataDir, SQLITE_FILE))) || (await exists(target))) return false
  const legacy = join(legacyDir, JSON_FILE)
  if (!(await exists(legacy))) return false
  await mkdir(dataDir, { recursive: true })
  await copyFile(legacy, target)
  if (await exists(legacy + '.bak')) await copyFile(legacy + '.bak', target + '.bak')
  return true
}

type Backend =
  | { kind: 'sqlite'; store: SqliteStore }
  /** Taşıma doğrulanamadı: eski JSON dosyasına yazılır. */
  | { kind: 'json'; db: Db; problem: string }
  /** Açılamadı: kayıt yapılmaz (bozuk dosyanın üzerine yazılmasın). store açıksa tümünü değiştirme (geri yükleme) yapılabilir. */
  | { kind: 'failed'; error: Error; store?: SqliteStore }

export class Storage {
  private queue: Promise<unknown> = Promise.resolve()

  private constructor(
    readonly dir: string,
    private backend: Backend,
  ) {}

  get sqlitePath(): string {
    return join(this.dir, SQLITE_FILE)
  }

  get jsonPath(): string {
    return join(this.dir, JSON_FILE)
  }

  static async open(dir: string): Promise<Storage> {
    await mkdir(dir, { recursive: true })
    return new Storage(dir, await Storage.openBackend(dir))
  }

  private static async openBackend(dir: string): Promise<Backend> {
    let store: SqliteStore
    try {
      store = new SqliteStore(join(dir, SQLITE_FILE))
    } catch (err) {
      return { kind: 'failed', error: new Error(`Veritabanı açılamadı: ${(err as Error).message}`) }
    }
    if (store.initialized) return { kind: 'sqlite', store }
    const jsonPath = join(dir, JSON_FILE)
    let raw: unknown
    try {
      raw = await readLegacyJson(jsonPath)
    } catch (err) {
      return { kind: 'failed', error: new Error(`Eski veri dosyası okunamadı: ${(err as Error).message}`), store }
    }
    if (raw == null) return { kind: 'sqlite', store }
    const db = normalizeDb(raw)
    try {
      store.importDb(db, JSON_FILE)
    } catch (err) {
      store.close()
      console.error('JSON -> SQLite taşıma yapılamadı', err)
      return { kind: 'json', db, problem: (err as Error).message }
    }
    await rename(jsonPath, `${jsonPath}.tasindi-${fileStamp()}`).catch((err) => console.error('JSON dosyası yeniden adlandırılamadı', err))
    return { kind: 'sqlite', store }
  }

  private enqueue<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = this.queue.catch(() => undefined).then(fn)
    this.queue = run
    return run
  }

  /** Kayıtlı veri (normalizeDb'den geçirilmemiş); hiç veri yoksa null. Açılamadıysa hata. */
  load(): Promise<Db | null> {
    return this.enqueue(() => {
      const b = this.backend
      if (b.kind === 'failed') throw b.error
      if (b.kind === 'json') return b.db
      return b.store.load()
    })
  }

  /** Yalnız değişenleri yazar. */
  saveChanges(changes: DbChanges): Promise<void> {
    return this.enqueue(async () => {
      const b = this.backend
      if (b.kind === 'failed') throw new Error('Veri dosyası açılamadığı için kayıt yapılmadı. Ayarlar › Veri\'den bir yedeği geri yükleyin.')
      if (isEmptyChanges(changes)) return
      if (b.kind === 'sqlite') b.store.applyChanges(changes)
      else {
        b.db = applyChanges(b.db, changes)
        await this.writeJson(b.db)
      }
    })
  }

  /** Tüm veriyi değiştirir (ilk kayıt, JSON yedeğinden geri yükleme, kayıt hatasından sonra). */
  saveAll(db: Db): Promise<void> {
    return this.enqueue(async () => {
      const b = this.backend
      if (b.kind === 'failed') {
        if (!b.store) throw new Error('Veritabanı açılamadığı için kayıt yapılmadı. Ayarlar › Veri\'den otomatik yedeği geri yükleyin.')
        // Eski veri okunamamıştı; kullanıcı yedekten geri yükledi: veritabanı artık bu veriyle başlar
        this.backend = { kind: 'sqlite', store: b.store }
        b.store.replaceAll(db)
        return
      }
      if (b.kind === 'sqlite') b.store.replaceAll(db)
      else {
        b.db = db
        await this.writeJson(db)
      }
    })
  }

  /** Eski yol: JSON dosyasına atomik yazma (önce geçici dosya, eski sürüm .bak). */
  private async writeJson(db: Db) {
    const path = this.jsonPath
    const tmp = path + '.tmp'
    await writeFile(tmp, JSON.stringify(db), 'utf8')
    await copyFile(path, path + '.bak').catch(() => undefined)
    await rename(tmp, path)
  }

  /** Açık SQLite deposu (yedek alma için); yoksa undefined. */
  get sqlite(): SqliteStore | undefined {
    return this.backend.kind === 'sqlite' ? this.backend.store : undefined
  }

  async info(extra: Pick<StorageInfo, 'backupFolder' | 'lastBackup'>): Promise<StorageInfo> {
    const b = this.backend
    const path = b.kind === 'json' ? this.jsonPath : this.sqlitePath
    const size = async (p: string) => (await stat(p).catch(() => undefined))?.size ?? 0
    const sizeBytes = (await size(path)) + (b.kind === 'json' ? 0 : await size(path + '-wal'))
    const store = b.kind === 'sqlite' ? b.store : undefined
    return {
      engine: b.kind,
      path,
      sizeBytes,
      documents: store?.count(),
      migratedAt: store?.getMeta('migratedAt'),
      problem: b.kind === 'json' ? b.problem : b.kind === 'failed' ? b.error.message : undefined,
      ...extra,
    }
  }

  /** Sıradaki yazmalar bitince fn'i tek başına çalıştırır (yedek alma, geri yükleme). */
  runExclusive<T>(fn: () => Promise<T> | T): Promise<T> {
    return this.enqueue(fn)
  }

  /**
   * Veritabanı dosyasını hazır bir dosyayla değiştirir (otomatik yedekten geri yükleme). Yalnız runExclusive içinde çağrılır.
   * Mevcut dosya silinmez: `aphos.sqlite.onceki-<tarih>` adıyla kalır.
   */
  async swapDatabaseFile(prepared: string): Promise<void> {
    const b = this.backend
    if (b.kind === 'json') throw new Error('Eski JSON dosyasıyla çalışılıyor; otomatik yedek geri yüklenemez.')
    b.store?.close()
    const path = this.sqlitePath
    const aside = `${path}.onceki-${fileStamp()}`
    if (await exists(path)) await rename(path, aside)
    for (const ext of ['-wal', '-shm']) {
      if (await exists(path + ext)) await rename(path + ext, aside + ext).catch(() => rm(path + ext, { force: true }))
    }
    await rename(prepared, path)
    this.backend = await Storage.openBackend(this.dir)
    if (this.backend.kind !== 'sqlite') throw new Error('Geri yüklenen veritabanı açılamadı')
  }

  /** Sıradaki yazmalar bitince veritabanını kapatır. */
  close(): Promise<void> {
    return this.enqueue(() => {
      const b = this.backend
      if (b.kind === 'sqlite') b.store.close()
      else if (b.kind === 'failed') b.store?.close()
    })
  }
}
