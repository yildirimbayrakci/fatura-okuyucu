import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { afterEach, describe, expect, it } from 'vitest'
import {
  applyArchiveResults,
  clientFolder,
  documentFileName,
  joinArchive,
  periodFolder,
  planArchive,
  relativeToArchive,
  releasedFiles,
  relinkGroup,
  safeSegment,
  sameTarget,
} from '../src/core/archive'
import { finalizeInvoice } from '../src/core/build'
import { emptyDb } from '../src/core/db'
import { buildRows } from '../src/core/report'
import type { Client, Db, Invoice } from '../src/core/types'
import { withWork } from '../src/core/work'
import { applyArchiveActions, hashFile, locateFile, trashStored } from '../src/main/archive'
import { inboxClientFor, inboxWatches } from '../src/main/inbox'

const A_VKN = '1270705309'
const B_VKN = '0690043212'
const OTHER = '3350432123'
const A: Client = { id: 'mA', name: 'Örnek İnşaat Ltd.', taxIds: [A_VKN] }
const B: Client = { id: 'mB', name: 'B/Tic: "Deneme"', taxIds: [B_VKN] }
const SINCE = '2026-09-01T00:00:00.000Z'

const dirs: string[] = []
async function tempDir(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), 'aphos-arsiv-'))
  dirs.push(d)
  return d
}
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

function inv(key: string, file: string, p: Partial<Invoice> = {}): Invoice {
  return finalizeInvoice({
    key,
    no: `ABC2026${key.padStart(9, '0')}`,
    date: '2026-08-12',
    currency: 'TRY',
    seller: { id: OTHER, name: 'TÜRK TELEKOM' },
    buyer: { id: A_VKN, name: 'A' },
    lineTotal: 100,
    vat: [{ rate: 20, base: 100, amount: 20 }],
    taxInclusive: 120,
    payable: 120,
    source: { kind: 'qr', file, fileName: file.split(/[\\/]/).pop()!, importedAt: '2026-09-10T08:00:00.000Z' },
    issues: [],
    ...p,
  })
}

function db(invoices: Invoice[], clients: Client[] = [A, B]): Db {
  const d = emptyDb()
  d.invoices = invoices
  d.settings.clients = clients
  return d
}

describe('Belgeler klasörü: adlar', () => {
  it('güvenli ad, mükellef ve dönem klasörü, belge adı', () => {
    expect(safeSegment('a<b>:c"d/e\\f|g?h*i.  ')).toBe('a b c d e f g h i')
    expect(safeSegment('CON')).toBe('_CON')
    expect(clientFolder(B)).toBe('B Tic Deneme (0690043212)')
    expect(periodFolder('2026-08')).toBe('2026/08 Ağustos')
    expect(periodFolder('')).toBe('Tarihsiz')
    expect(documentFileName({ date: '2026-08-12', no: 'ABC1' }, 'TÜRK TELEKOM A.Ş.', '.pdf')).toBe('2026-08-12_TÜRK TELEKOM A.Ş_ABC1.pdf')
    expect(sameTarget('a/b (2).pdf', 'a/b.pdf')).toBe(true)
    expect(sameTarget('a/c.pdf', 'a/b.pdf')).toBe(false)
    expect(joinArchive('C:\\Aphos\\Belgeler\\', 'x/y.pdf')).toBe('C:\\Aphos\\Belgeler\\x\\y.pdf')
    expect(relativeToArchive('C:\\Aphos\\Belgeler', 'c:\\aphos\\belgeler\\x\\y.pdf')).toBe('x/y.pdf')
    expect(relativeToArchive('C:\\Aphos\\Belgeler', 'C:\\Başka\\y.pdf')).toBeUndefined()
  })
})

describe('Belgeler klasörü: plan', () => {
  const root = 'C:\\Aphos\\Belgeler'

  it('yeni yüklenenler toplanır, eskiler yalnız istenince; çok belgeli dosya tek grup', () => {
    const d = db([
      inv('1', 'C:\\Dosyalar\\a.pdf'),
      inv('2', 'C:\\Dosyalar\\cok.pdf', { date: '2026-08-20' }),
      inv('3', 'C:\\Dosyalar\\cok.pdf', { date: '2026-08-05' }),
      inv('4', 'C:\\Dosyalar\\eski.pdf', { source: { kind: 'qr', file: 'C:\\Dosyalar\\eski.pdf', fileName: 'eski.pdf', importedAt: '2026-05-01T00:00:00.000Z' } }),
    ])
    const plan = planArchive(d, buildRows(d), { root, since: SINCE })
    expect(plan.actions.map((a) => [a.kind, a.folder, a.name])).toEqual([
      ['store', 'Örnek İnşaat Ltd (1270705309)/2026/08 Ağustos/Alış', `2026-08-12_TÜRK TELEKOM_${inv('1', '').no}.pdf`],
      ['store', 'Örnek İnşaat Ltd (1270705309)/2026/08 Ağustos/Alış', '2026-08-05_cok.pdf'],
    ])
    expect(plan.pendingOld).toBe(1)
    expect(planArchive(d, buildRows(d), { root, since: SINCE, includeOld: true }).actions).toHaveLength(3)
  })

  it('iki mükellef arasındaki belge: ikinci klasörde bağlantı; atanmamış ve ZIP girişi', () => {
    const d = db([
      inv('x', 'C:\\D\\x.pdf', { seller: { id: B_VKN, name: 'B' } }),
      inv('y', 'C:\\D\\y.xml', { buyer: { id: '9999999999' } }),
      inv('z', 'C:\\D\\paket.zip', { source: { kind: 'xml', file: 'C:\\D\\paket.zip', entry: 'klasor/z.xml', fileName: 'paket.zip', importedAt: SINCE } }),
    ])
    const [x, y, z] = planArchive(d, buildRows(d), { root, since: SINCE }).actions
    expect(x.folder).toBe('B Tic Deneme (0690043212)/2026/08 Ağustos/Satış')
    expect(x.links).toEqual(['Örnek İnşaat Ltd (1270705309)/2026/08 Ağustos/Alış'])
    expect(y.folder).toBe('_Atanmamış/2026/08 Ağustos')
    expect(z).toMatchObject({ entry: 'klasor/z.xml' })
    expect(z.name.endsWith('.xml')).toBe(true)
  })

  it('sonuç yazılır; dönem değişince taşıma, kök değişince yalnız yol düzeltme; silinen dosyalar', () => {
    let d = db([inv('1', 'C:\\Dosyalar\\a.pdf')])
    const plan = planArchive(d, buildRows(d), { root, since: SINCE })
    const rel = `${plan.actions[0].folder}/${plan.actions[0].name}`
    d = applyArchiveResults(d, plan, [{ id: plan.actions[0].id, ok: true, rel, sha256: 'abc', size: 3, links: [] }], root)
    const s = d.invoices[0].source
    expect(s.file).toBe(joinArchive(root, rel))
    expect(s.stored).toMatchObject({ rel, sha256: 'abc', original: 'C:\\Dosyalar\\a.pdf' })
    expect(planArchive(d, buildRows(d), { root, since: SINCE }).actions).toEqual([])

    // Kayıt dönemi Eylül'e taşındı: dosya da taşınır
    const moved = { ...d, invoices: d.invoices.map((i) => withWork(i, 'mA', { period: '2026-09' })) }
    const mv = planArchive(moved, buildRows(moved), { root, since: SINCE }).actions[0]
    expect(mv).toMatchObject({ kind: 'move', from: rel, folder: 'Örnek İnşaat Ltd (1270705309)/2026/09 Eylül/Alış', sha256: 'abc' })

    // Başka bilgisayar: kök farklı, dosya işlemi yok
    const p2 = planArchive(d, buildRows(d), { root: 'D:\\Yeni\\Belgeler', since: SINCE })
    expect(p2.actions).toEqual([])
    const fixed = applyArchiveResults(d, p2, [], 'D:\\Yeni\\Belgeler')
    expect(fixed.invoices[0].source.file).toBe(joinArchive('D:\\Yeni\\Belgeler', rel))

    expect(releasedFiles(d, { ...d, invoices: [] })).toEqual([{ rel, links: undefined }])
    expect(releasedFiles(d, d)).toEqual([])
  })

  it('uzun kök ve unvanlarda tam yol 240 karakteri aşmaz (Windows 260 sınırı)', () => {
    const long = 'C:\\Users\\uzun-bir-kullanici-adi\\AppData\\Local\\Temp\\bir\\takim\\klasorler\\daha\\Aphos\\Belgeler'
    const c: Client = { id: 'mL', name: 'ÇOK UZUN UNVANLI ANONİM ŞİRKET İNŞAAT TAAHHÜT TURİZM GIDA SANAYİ VE TİCARET LİMİTED', taxIds: [A_VKN] }
    const d = db([inv('1', 'C:\\D\\a.pdf', { seller: { id: OTHER, name: 'KARŞI TARAF '.repeat(12) } })], [c])
    const [a] = planArchive(d, buildRows(d), { root: long, since: SINCE }).actions
    expect(clientFolder(c).length).toBeLessThanOrEqual(62)
    expect(`${long}\\${a.folder}\\${a.name}`.length).toBeLessThanOrEqual(240)
    expect(a.name.endsWith('.pdf')).toBe(true)
  })

  it('arada başka dosyaya geçen belgeye sonuç yazılmaz; yeniden bağlama', () => {
    const d = db([inv('1', 'C:\\D\\a.pdf')])
    const plan = planArchive(d, buildRows(d), { root, since: SINCE })
    const changed = { ...d, invoices: [{ ...d.invoices[0], source: { ...d.invoices[0].source, file: 'C:\\D\\a.xml' } }] }
    expect(applyArchiveResults(changed, plan, [{ id: plan.actions[0].id, ok: true, rel: 'x/a.pdf', sha256: 'h', size: 1 }], root)).toBe(changed)

    const stored = applyArchiveResults(d, plan, [{ id: plan.actions[0].id, ok: true, rel: 'x/a.pdf', sha256: 'h', size: 1 }], root)
    const inside = relinkGroup(stored, stored.invoices[0], `${root}\\y\\a.pdf`, root)
    expect(inside.invoices[0].source.stored?.rel).toBe('y/a.pdf')
    const outside = relinkGroup(stored, stored.invoices[0], 'E:\\Yedek\\a.pdf', root)
    expect(outside.invoices[0].source).toMatchObject({ file: 'E:\\Yedek\\a.pdf' })
    expect(outside.invoices[0].source.stored).toBeUndefined()
  })
})

describe('Belgeler klasörü: dosya işlemleri', () => {
  it('dışarıdan kopyalar, gelen klasöründen taşır, ZIP girişini çıkarır, aynı içeriği yinelemez, çakışmada (2)', async () => {
    const base = await tempDir()
    const root = join(base, 'Belgeler')
    const incoming = join(base, 'Telefondan Gelenler')
    const outside = join(base, 'Dosyalarım')
    await mkdir(incoming, { recursive: true })
    await mkdir(outside, { recursive: true })
    await writeFile(join(outside, 'a.pdf'), 'PDF-A')
    await writeFile(join(incoming, 'f.jpg'), 'JPG')
    const zip = new JSZip()
    zip.file('ic/z.xml', '<xml/>')
    await writeFile(join(outside, 'p.zip'), await zip.generateAsync({ type: 'uint8array' }))
    await writeFile(join(outside, 'b.pdf'), 'PDF-B')

    const roots = { root, incoming: [incoming] }
    const r = await applyArchiveActions(roots, [
      { id: '1', kind: 'store', source: join(outside, 'a.pdf'), folder: 'M (1)/2026/08 Ağustos/Alış', name: 'belge.pdf', links: ['N (2)/2026/08 Ağustos/Satış'] },
      { id: '2', kind: 'store', source: join(incoming, 'f.jpg'), folder: 'M (1)/2026/08 Ağustos/Alış', name: 'fis.jpg', links: [] },
      { id: '3', kind: 'store', source: join(outside, 'p.zip'), entry: 'ic/z.xml', folder: '_Atanmamış/Tarihsiz', name: 'z.xml', links: [] },
      { id: '4', kind: 'store', source: join(outside, 'a.pdf'), folder: 'M (1)/2026/08 Ağustos/Alış', name: 'belge.pdf', links: [] },
      { id: '5', kind: 'store', source: join(outside, 'b.pdf'), folder: 'M (1)/2026/08 Ağustos/Alış', name: 'belge.pdf', links: [] },
      { id: '6', kind: 'store', source: join(outside, 'yok.pdf'), folder: 'x', name: 'yok.pdf', links: [] },
      { id: '7', kind: 'store', source: join(outside, 'b.pdf'), folder: '../../dışarı', name: 'k.pdf', links: [] },
    ])
    expect(r.map((x) => [x.id, x.ok, x.rel])).toEqual([
      ['1', true, 'M (1)/2026/08 Ağustos/Alış/belge.pdf'],
      ['2', true, 'M (1)/2026/08 Ağustos/Alış/fis.jpg'],
      ['3', true, '_Atanmamış/Tarihsiz/z.xml'],
      ['4', true, 'M (1)/2026/08 Ağustos/Alış/belge.pdf'],
      ['5', true, 'M (1)/2026/08 Ağustos/Alış/belge (2).pdf'],
      ['6', false, undefined],
      ['7', true, 'dışarı/k.pdf'],
    ])
    expect(r[0].links).toEqual(['N (2)/2026/08 Ağustos/Satış/belge.pdf'])
    expect(r[0].sha256).toBe((await hashFile(join(outside, 'a.pdf'))).sha256)
    // Asıl dosyalar yerinde; gelen klasöründeki taşındı
    expect(await readFile(join(outside, 'a.pdf'), 'utf8')).toBe('PDF-A')
    expect(await readdir(incoming)).toEqual([])
    expect(await readFile(join(root, '_Atanmamış', 'Tarihsiz', 'z.xml'), 'utf8')).toBe('<xml/>')
    // Bağlantı ek yer kaplamaz: aynı dosya (Windows NTFS'te bağlantı sayısı 2)
    expect((await stat(join(root, 'N (2)', '2026', '08 Ağustos', 'Satış', 'belge.pdf'))).nlink).toBe(2)
  })

  it('taşır (eski klasör boşsa silinir), elle taşınmış dosyayı parmak iziyle bulur, silineni _Silinenler\'e alır', async () => {
    const base = await tempDir()
    const root = join(base, 'Belgeler')
    const src = join(base, 'a.pdf')
    await writeFile(src, 'PDF-A')
    const roots = { root, incoming: [] }
    const [s] = await applyArchiveActions(roots, [{ id: '1', kind: 'store', source: src, folder: 'M/2026/08 Ağustos/Alış', name: 'a.pdf', links: ['N/2026/08 Ağustos/Satış'] }])

    const [m] = await applyArchiveActions(roots, [
      { id: '1', kind: 'move', from: s.rel, sha256: s.sha256, size: s.size, folder: 'M/2026/09 Eylül/Alış', name: 'a.pdf', links: [], oldLinks: s.links },
    ])
    expect(m.rel).toBe('M/2026/09 Eylül/Alış/a.pdf')
    expect(await readdir(join(root, 'M', '2026'))).toEqual(['09 Eylül'])
    expect(await readdir(root)).toEqual(['M'])

    // Kullanıcı dosyayı Gezgin'de başka yere taşıdı
    await mkdir(join(root, 'Elle'), { recursive: true })
    const { rename } = await import('node:fs/promises')
    await rename(join(root, 'M', '2026', '09 Eylül', 'Alış', 'a.pdf'), join(root, 'Elle', 'baska-ad.pdf'))
    expect(await locateFile([root], { sha256: m.sha256, size: m.size })).toBe(join(root, 'Elle', 'baska-ad.pdf'))
    const [m2] = await applyArchiveActions(roots, [{ id: '1', kind: 'move', from: m.rel, sha256: m.sha256, size: m.size, folder: 'M/2026/09 Eylül/Alış', name: 'a.pdf', links: [] }])
    expect(m2).toMatchObject({ ok: true, rel: 'M/2026/09 Eylül/Alış/a.pdf' })

    expect(await trashStored(root, [{ rel: m2.rel! }], new Date(2026, 8, 26))).toBe(1)
    expect(await readFile(join(root, '_Silinenler', '2026-09-26', 'a.pdf'), 'utf8')).toBe('PDF-A')
    expect(await readdir(root)).toEqual(['_Silinenler'])
  })
})

describe('Gelen kutusu', () => {
  const clients = [
    { id: 'mA', folder: clientFolder(A), name: A.name, taxIds: A.taxIds },
    { id: 'mB', folder: clientFolder(B), name: B.name, taxIds: B.taxIds },
  ]
  it('klasör adına, parantezdeki numaraya ya da unvana göre mükellef', () => {
    expect(inboxClientFor(`${clientFolder(A)}\\fatura.pdf`, clients)).toBe('mA')
    expect(inboxClientFor('Başka Ad (0690043212)\\f.jpg', clients)).toBe('mB')
    expect(inboxClientFor('örnek inşaat ltd.\\alt\\f.jpg', clients)).toBe('mA')
    expect(inboxClientFor('fatura.pdf', clients)).toBeUndefined()
    expect(inboxClientFor('Tanımsız\\f.pdf', clients)).toBeUndefined()
  })
  it('yalnız desteklenen dosyalar; _ ile başlayan klasörler ve geçici dosyalar izlenmez', () => {
    expect(inboxWatches('A\\f.pdf')).toBe(true)
    expect(inboxWatches('A\\_Okunamadı\\f.pdf')).toBe(false)
    expect(inboxWatches('A\\notlar.docx')).toBe(false)
    expect(inboxWatches('A\\~$f.pdf')).toBe(false)
  })
})
