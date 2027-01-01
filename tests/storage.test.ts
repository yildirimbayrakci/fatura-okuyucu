import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { finalizeInvoice } from '../src/core/build'
import { emptyDb, normalizeDb } from '../src/core/db'
import { dedupeInvoices, diffDb } from '../src/core/dbDiff'
import { RECEIPT_SCENARIO } from '../src/core/receipt/toInvoice'
import type { Db, Invoice } from '../src/core/types'
import { withWork } from '../src/core/work'
import { backupNow, backupsToKeep, listBackups, pruneBackups, restoreBackup } from '../src/main/backups'
import { JSON_FILE, migrateLegacyData, SQLITE_FILE, Storage } from '../src/main/store'

const dirs: string[] = []
const open: Storage[] = []

async function tempDir(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), 'aphos-depo-'))
  dirs.push(d)
  return d
}

async function openStorage(dir: string): Promise<Storage> {
  const s = await Storage.open(dir)
  open.push(s)
  return s
}

afterEach(async () => {
  for (const s of open.splice(0)) await s.close()
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

function inv(key: string, p: Partial<Invoice> = {}): Invoice {
  return finalizeInvoice({
    key,
    no: key.toUpperCase().padEnd(16, '0'),
    date: '2026-07-10',
    currency: 'TRY',
    seller: { id: '3099001440', name: 'SATICI' },
    buyer: { id: '1099001213', name: 'A' },
    lineTotal: 100,
    vat: [{ rate: 20, base: 100, amount: 20 }],
    taxInclusive: 120,
    payable: 120,
    source: { kind: 'qr', file: 'C:\\Belgeler\\a.pdf', fileName: 'a.pdf', importedAt: '2026-08-01T10:00:00.000Z' },
    issues: [],
    ...p,
  })
}

function sampleDb(): Db {
  const d = emptyDb()
  return {
    ...d,
    invoices: [inv('a'), inv('b', { note: 'Türkçe: İĞÜŞÖÇ ığüşöç' }), inv('c')],
    settings: {
      ...d.settings,
      clients: [{ id: 'mA', name: 'A Ltd', taxIds: ['1099001213'], closed: { '2026-06': '2026-07-20T10:00:00.000Z' } }],
      parties: { '3099001440': { name: 'Satıcı A.Ş.', categoryId: 'cat_2' } },
      babsLimit: 7000,
      receiptOcr: 'suspicious',
    },
  }
}

/** JSON'a yazılıp okunmuş hali (undefined alanlar düşer), veritabanından okunanla karşılaştırmak için. */
const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x))

describe('veri deposu: JSON -> SQLite taşıma', () => {
  it('eski JSON dosyasını taşır, doğrular ve yeniden adlandırır; ikinci açılışta taşımaz', async () => {
    const dir = await tempDir()
    // 0.8 öncesi biçim: saat alanı, "Z0121-" önekli fiş no; aynı anahtarlı iki kayıt
    const legacy = {
      ...sampleDb(),
      invoices: [
        { ...inv('a'), time: '10:15' },
        inv('b'),
        inv('fis', { scenario: RECEIPT_SCENARIO, no: 'Z0121-F0001', buyer: { id: '' } }),
        inv('a', { note: 'sonraki kopya' }),
      ],
    }
    await writeFile(join(dir, JSON_FILE), JSON.stringify(legacy), 'utf8')

    const s = await openStorage(dir)
    const info = await s.info({ backupFolder: '' })
    expect(info.engine).toBe('sqlite')
    expect(info.documents).toBe(3)
    expect(info.migratedAt).toBeTruthy()

    const expected = normalizeDb(legacy)
    const loaded = await s.load()
    expect(loaded).toEqual(plain({ ...expected, invoices: dedupeInvoices(expected.invoices) }))
    expect(loaded!.invoices.find((i) => i.key === 'fis')!.no).toBe('F0001')
    expect(loaded!.invoices.find((i) => i.key === 'a')!.note).toBe('sonraki kopya')

    const files = await readdir(dir)
    expect(files).not.toContain(JSON_FILE)
    expect(files.some((f) => f.startsWith(`${JSON_FILE}.tasindi-`))).toBe(true)

    await s.close()
    open.splice(0)
    const again = await openStorage(dir)
    expect(await again.load()).toEqual(loaded)
  })

  it('bozuk JSON yerine .bak dosyasını taşır', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, JSON_FILE), '{"invoices": [', 'utf8')
    await writeFile(join(dir, JSON_FILE + '.bak'), JSON.stringify(sampleDb()), 'utf8')
    const s = await openStorage(dir)
    expect((await s.load())!.invoices.map((i) => i.key)).toEqual(['a', 'b', 'c'])
  })

  it('veri okunamazsa kayıt yapmaz; kullanıcı yedekten geri yükleyince veritabanı o veriyle başlar', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, JSON_FILE), 'bozuk', 'utf8')
    await writeFile(join(dir, JSON_FILE + '.bak'), 'bozuk', 'utf8')
    const s = await openStorage(dir)
    expect((await s.info({ backupFolder: '' })).engine).toBe('failed')
    await expect(s.load()).rejects.toThrow(/okunamadı/)
    await expect(s.saveChanges({ upsert: [inv('x')], remove: [] })).rejects.toThrow(/kayıt yapılmadı/)
    expect(await readFile(join(dir, JSON_FILE), 'utf8')).toBe('bozuk')

    await s.saveAll(sampleDb())
    expect((await s.info({ backupFolder: '' })).engine).toBe('sqlite')
    expect((await s.load())!.invoices).toHaveLength(3)
    expect(await readFile(join(dir, JSON_FILE), 'utf8')).toBe('bozuk')
  })

  it('yeni kurulumda ilk kayda kadar boş kalır', async () => {
    const s = await openStorage(await tempDir())
    expect(await s.load()).toBeNull()
  })

  it('eski "Fatura Okuyucu" verisi veritabanı varken kopyalanmaz', async () => {
    const dir = await tempDir()
    const legacyDir = join(dir, 'Fatura Okuyucu')
    const dataDir = join(dir, 'Aphos')
    await mkdir(legacyDir, { recursive: true })
    await writeFile(join(legacyDir, JSON_FILE), JSON.stringify(sampleDb()), 'utf8')
    await mkdir(dataDir, { recursive: true })
    await writeFile(join(dataDir, SQLITE_FILE), '')
    expect(await migrateLegacyData(dataDir, legacyDir)).toBe(false)
    await rm(join(dataDir, SQLITE_FILE))
    expect(await migrateLegacyData(dataDir, legacyDir)).toBe(true)
  })
})

describe('veri deposu: kayıt', () => {
  it('yalnız değişenleri yazar; silme, anahtar değişimi, liste ve ayarlar', async () => {
    const dir = await tempDir()
    const s = await openStorage(dir)
    const first = sampleDb()
    await s.saveAll(first)

    const next: Db = {
      ...first,
      invoices: [withWork(first.invoices[0], 'mA', { status: 'done', period: '2026-08' }), { ...first.invoices[2], key: 'c2' }, inv('d')],
      categories: first.categories.slice(1),
      settings: { ...first.settings, clients: [...first.settings.clients, { id: 'mB', name: 'B', taxIds: ['0199001050'] }], babsLimit: undefined },
    }
    await s.saveChanges(diffDb(first, next))
    await s.close()
    open.splice(0)

    const loaded = await (await openStorage(dir)).load()
    expect(loaded).toEqual(plain(next))
    expect(loaded!.invoices[0].work?.mA?.status).toBe('done')
  })

  it('20.000 belgede tek değişiklik hızlı yazılır', async () => {
    const dir = await tempDir()
    const s = await openStorage(dir)
    const filler = 'kalem açıklaması '.repeat(40)
    const d: Db = { ...sampleDb(), invoices: Array.from({ length: 20_000 }, (_, i) => inv(`k${i}`, { itemsText: filler })) }
    let t = performance.now()
    await s.saveAll(d)
    const saveAllMs = performance.now() - t

    const next = { ...d, invoices: d.invoices.map((x, i) => (i === 12_345 ? withWork(x, 'mA', { status: 'checked' }) : x)) }
    t = performance.now()
    await s.saveChanges(diffDb(d, next))
    const oneChangeMs = performance.now() - t

    await s.close()
    open.splice(0)
    t = performance.now()
    const loaded = await (await openStorage(dir)).load()
    const loadMs = performance.now() - t
    console.log(`20k belge: tümü ${Math.round(saveAllMs)} ms, tek değişiklik ${Math.round(oneChangeMs)} ms, açılış ${Math.round(loadMs)} ms`)
    expect(loaded!.invoices).toHaveLength(20_000)
    expect(loaded!.invoices[12_345].work?.mA?.status).toBe('checked')
    expect(oneChangeMs).toBeLessThan(250)
  })
})

describe('otomatik yedek', () => {
  it('yedek alır, listeler ve geri yükler; önceki dosya ve güvenlik yedeği kalır', async () => {
    const dir = await tempDir()
    const folder = join(dir, 'Yedekler')
    const s = await openStorage(dir)
    const first = sampleDb()
    await s.saveAll(first)
    const b1 = await backupNow(s, folder)
    expect(b1.name).toMatch(/^aphos-\d{4}-\d{2}-\d{2}_\d{4}\.sqlite\.gz$/)

    await s.saveChanges(diffDb(first, { ...first, invoices: [] }))
    expect((await s.load())!.invoices).toHaveLength(0)

    // Aynı dakikada alınan güvenlik yedeği b1'in üzerine yazmasın diye b1 eski bir tarihe taşınır
    const old = 'aphos-2026-01-02_0900.sqlite.gz'
    const { rename } = await import('node:fs/promises')
    await rename(join(folder, b1.name), join(folder, old))
    await restoreBackup(s, folder, old)

    expect((await s.load())!.invoices.map((i) => i.key)).toEqual(['a', 'b', 'c'])
    const names = (await listBackups(folder)).map((b) => b.name)
    expect(names).toContain(old)
    expect(names.length).toBe(2)
    expect((await readdir(dir)).some((f) => f.startsWith(`${SQLITE_FILE}.onceki-`))).toBe(true)
    await expect(restoreBackup(s, folder, '..\\aphos.sqlite')).rejects.toThrow(/Geçersiz/)
  })

  it('açılamayan veritabanı otomatik yedekten geri yüklenebilir', async () => {
    const good = await tempDir()
    const folder = join(good, 'Yedekler')
    const s1 = await openStorage(good)
    await s1.saveAll(sampleDb())
    const b = await backupNow(s1, folder)

    const broken = await tempDir()
    await writeFile(join(broken, SQLITE_FILE), 'bu bir veritabanı değil '.repeat(100))
    const s2 = await openStorage(broken)
    expect((await s2.info({ backupFolder: '' })).engine).toBe('failed')
    await expect(s2.saveAll(sampleDb())).rejects.toThrow(/açılamadığı/)
    await restoreBackup(s2, folder, b.name)
    expect((await s2.load())!.invoices).toHaveLength(3)
  })

  it('son 7 gün, 4 hafta ve 6 ayın en yenisini tutar', () => {
    const names: string[] = []
    // 2026-01-01'den 2026-09-26'ya her gün 09:00 ve 17:30
    for (let d = new Date(2026, 0, 1); d <= new Date(2026, 8, 26); d.setDate(d.getDate() + 1)) {
      const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      names.push(`aphos-${day}_0900.sqlite.gz`, `aphos-${day}_1730.sqlite.gz`)
    }
    names.push('baska-dosya.txt')
    const keep = backupsToKeep(names)
    // Son 7 gün (akşam yedekleri)
    for (const day of ['20', '21', '22', '23', '24', '25', '26']) expect(keep.has(`aphos-2026-09-${day}_1730.sqlite.gz`)).toBe(true)
    expect(keep.has('aphos-2026-09-26_0900.sqlite.gz')).toBe(false)
    // Önceki haftaların (pazar) ve ayların (son gün) en yenisi
    expect(keep.has('aphos-2026-09-13_1730.sqlite.gz')).toBe(true)
    expect(keep.has('aphos-2026-08-31_1730.sqlite.gz')).toBe(true)
    expect(keep.has('aphos-2026-04-30_1730.sqlite.gz')).toBe(true)
    expect(keep.has('aphos-2026-03-31_1730.sqlite.gz')).toBe(false)
    expect(keep.has('baska-dosya.txt')).toBe(false)
    expect(keep.size).toBeLessThanOrEqual(7 + 4 + 6)
  })

  it('ayıklama yalnız yedek dosyalarını siler', async () => {
    const folder = await tempDir()
    for (let day = 1; day <= 12; day++) await writeFile(join(folder, `aphos-2026-09-${String(day).padStart(2, '0')}_0900.sqlite.gz`), 'x')
    await writeFile(join(folder, 'notlar.txt'), 'dokunma')
    const removed = await pruneBackups(folder)
    expect(removed.length).toBeGreaterThan(0)
    expect(await readdir(folder)).toContain('notlar.txt')
  })
})
