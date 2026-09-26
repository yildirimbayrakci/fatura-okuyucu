// SQLite veritabanı (Node'un yerleşik node:sqlite modülü; yerel modül derlemesi gerekmez).
// 1. adım: belgeler, mükellefler, kategoriler, cariler ve ayarlar JSON metni olarak satırlarda; sorgu için birkaç sütun ayrıca yazılır.
// Kayıt yalnız değişen satırları yazar (tek işlem içinde), bu yüzden bir tıklama bütün dosyayı yeniden yazmaz.

import { isDeepStrictEqual } from 'node:util'
import { DatabaseSync } from 'node:sqlite'
import { baseSettings, dedupeInvoices, type DbChanges } from '../core/dbDiff'
import type { Category, Client, Db, Invoice, PartyInfo } from '../core/types'

/** Bu sürümün şema sürümü (PRAGMA user_version). */
export const SCHEMA_VERSION = 1

const SCHEMA_V1 = `
CREATE TABLE documents (
  key TEXT PRIMARY KEY,
  seq INTEGER NOT NULL,
  date TEXT,
  no TEXT,
  seller_id TEXT,
  buyer_id TEXT,
  scenario TEXT,
  imported_at TEXT,
  json TEXT NOT NULL
);
CREATE INDEX documents_seq ON documents(seq);
CREATE TABLE clients (pos INTEGER PRIMARY KEY, id TEXT NOT NULL, name TEXT, json TEXT NOT NULL);
CREATE TABLE categories (pos INTEGER PRIMARY KEY, id TEXT NOT NULL, json TEXT NOT NULL);
CREATE TABLE parties (tax_id TEXT PRIMARY KEY, json TEXT NOT NULL);
CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL);
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
`

type Row = Record<string, unknown>

export class SqliteStore {
  private readonly db: DatabaseSync

  constructor(readonly path: string) {
    this.db = new DatabaseSync(path, { timeout: 5000 })
    try {
      this.db.exec('PRAGMA journal_mode = WAL')
      this.db.exec('PRAGMA synchronous = FULL')
      this.migrateSchema()
    } catch (err) {
      this.db.close()
      throw err
    }
  }

  private migrateSchema() {
    const version = Number((this.db.prepare('PRAGMA user_version').get() as Row).user_version)
    if (version > SCHEMA_VERSION) throw new Error('Veritabanı daha yeni bir Aphos sürümüyle oluşturulmuş; Aphos\'u güncelleyin.')
    if (version === SCHEMA_VERSION) return
    this.transaction(() => {
      if (version < 1) this.db.exec(SCHEMA_V1)
      this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    })
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const out = fn()
      this.db.exec('COMMIT')
      return out
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }

  /** Veri yazıldı mı (boş, yeni oluşturulmuş dosya değil mi). */
  get initialized(): boolean {
    return !!this.getMeta('initializedAt')
  }

  getMeta(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as Row | undefined
    return typeof row?.value === 'string' ? row.value : undefined
  }

  setMeta(key: string, value: string) {
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  }

  /** Veritabanındaki Db (normalizeDb'den geçirilmemiş); hiç veri yazılmadıysa null. */
  load(): Db | null {
    if (!this.initialized) return null
    const parse = (rows: Row[]) => rows.map((r) => JSON.parse(r.json as string))
    const invoices = parse(this.db.prepare('SELECT json FROM documents ORDER BY seq').all() as Row[]) as Invoice[]
    const clients = parse(this.db.prepare('SELECT json FROM clients ORDER BY pos').all() as Row[]) as Client[]
    const categories = parse(this.db.prepare('SELECT json FROM categories ORDER BY pos').all() as Row[]) as Category[]
    const parties: Record<string, PartyInfo> = {}
    for (const r of this.db.prepare('SELECT tax_id, json FROM parties').all() as Row[]) parties[r.tax_id as string] = JSON.parse(r.json as string)
    const settingsRow = this.db.prepare('SELECT json FROM settings WHERE id = 1').get() as Row | undefined
    const rest = settingsRow ? JSON.parse(settingsRow.json as string) : {}
    return { version: 1, invoices, categories, settings: { ...rest, clients, parties } }
  }

  /** Belge sayısı (bilgi ve testler için). */
  count(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM documents').get() as Row).n)
  }

  private upsertInvoices(invoices: Invoice[]) {
    if (!invoices.length) return
    let seq = Number((this.db.prepare('SELECT COALESCE(MAX(seq), -1) + 1 AS n FROM documents').get() as Row).n)
    const stmt = this.db.prepare(
      `INSERT INTO documents (key, seq, date, no, seller_id, buyer_id, scenario, imported_at, json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET date = excluded.date, no = excluded.no, seller_id = excluded.seller_id, buyer_id = excluded.buyer_id,
         scenario = excluded.scenario, imported_at = excluded.imported_at, json = excluded.json`,
    )
    for (const inv of invoices) {
      stmt.run(
        inv.key,
        seq++,
        inv.date ?? null,
        inv.no ?? null,
        inv.seller?.id ?? null,
        inv.buyer?.id ?? null,
        inv.scenario ?? null,
        inv.source?.importedAt ?? null,
        JSON.stringify(inv),
      )
    }
  }

  private writeClients(clients: Client[]) {
    this.db.exec('DELETE FROM clients')
    const stmt = this.db.prepare('INSERT INTO clients (pos, id, name, json) VALUES (?, ?, ?, ?)')
    clients.forEach((c, i) => stmt.run(i, c.id, c.name ?? null, JSON.stringify(c)))
  }

  private writeCategories(categories: Category[]) {
    this.db.exec('DELETE FROM categories')
    const stmt = this.db.prepare('INSERT INTO categories (pos, id, json) VALUES (?, ?, ?)')
    categories.forEach((c, i) => stmt.run(i, c.id, JSON.stringify(c)))
  }

  private writeParties(parties: Record<string, PartyInfo>) {
    this.db.exec('DELETE FROM parties')
    const stmt = this.db.prepare('INSERT INTO parties (tax_id, json) VALUES (?, ?)')
    for (const [taxId, info] of Object.entries(parties)) stmt.run(taxId, JSON.stringify(info))
  }

  private writeSettings(settings: object) {
    this.db.prepare('INSERT INTO settings (id, json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json').run(JSON.stringify(settings))
  }

  private markInitialized() {
    if (!this.initialized) this.setMeta('initializedAt', new Date().toISOString())
  }

  private replaceAllRows(db: Db) {
    this.db.exec('DELETE FROM documents')
    this.upsertInvoices(dedupeInvoices(db.invoices))
    this.writeClients(db.settings.clients)
    this.writeCategories(db.categories)
    this.writeParties(db.settings.parties)
    this.writeSettings(baseSettings(db.settings))
    this.markInitialized()
  }

  /** Değişen satırları tek işlemde yazar. */
  applyChanges(c: DbChanges) {
    this.transaction(() => {
      if (c.remove.length) {
        const del = this.db.prepare('DELETE FROM documents WHERE key = ?')
        for (const key of c.remove) del.run(key)
      }
      this.upsertInvoices(c.upsert)
      if (c.clients) this.writeClients(c.clients)
      if (c.categories) this.writeCategories(c.categories)
      if (c.parties) this.writeParties(c.parties)
      if (c.settings) this.writeSettings(c.settings)
      this.markInitialized()
    })
  }

  /** Tüm veriyi değiştirir (yedekten geri yükleme, kayıt hatasından sonra). */
  replaceAll(db: Db) {
    this.transaction(() => this.replaceAllRows(db))
  }

  /**
   * JSON'dan taşıma: hepsini yazar, aynı işlem içinde geri okuyup karşılaştırır; farklıysa hiçbir şey yazılmaz (hata fırlatır).
   * Aynı anahtarlı belgeler tekilleştirilir; kaç tane düştüğü döner.
   */
  importDb(db: Db, source: string): { documents: number; duplicates: number } {
    return this.transaction(() => {
      this.replaceAllRows(db)
      this.setMeta('migratedFrom', source)
      this.setMeta('migratedAt', new Date().toISOString())
      const expected = JSON.parse(JSON.stringify({ ...db, invoices: dedupeInvoices(db.invoices) }))
      if (!isDeepStrictEqual(this.load(), expected)) throw new Error('Taşınan veri geri okunduğunda aynı çıkmadı')
      const documents = this.count()
      return { documents, duplicates: db.invoices.length - documents }
    })
  }

  /** Hızlı bütünlük denetimi: sorun yoksa 'ok'. */
  quickCheck(): string {
    const rows = this.db.prepare('PRAGMA quick_check').all() as Row[]
    return rows.map((r) => String(Object.values(r)[0])).join('; ')
  }

  /** Yedek alma için (node:sqlite backup) bağlantı. */
  get connection(): DatabaseSync {
    return this.db
  }

  close() {
    if (this.db.isOpen) this.db.close()
  }
}
