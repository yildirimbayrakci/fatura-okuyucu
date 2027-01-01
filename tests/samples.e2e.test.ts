// Gerçek örnek PDF'ler üzerinde uçtan uca okuma testi (klasör yoksa atlanır).

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { invoicesFromScans, scanPdf } from '../src/core/pdfPipeline'
import type { Invoice } from '../src/core/types'
import { getNodeEngine } from './helpers/nodePdfEnv'
import { EXAMPLES, realValue } from './helpers/samples'

function listPdfs(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (p === resolve(__dirname, '..') || name === 'node_modules') continue
    if (statSync(p).isDirectory()) out.push(...listPdfs(p))
    else if (/\.pdf$/i.test(name)) out.push(p)
  }
  return out
}

// examples/ içinde yalnız e-Fatura ve e-Arşiv klasörleri (noter makbuzları notary.test.ts'te); yoksa eski düzen: üst klasör
const files = existsSync(EXAMPLES)
  ? ['e-fatura', 'e-arşiv'].map((d) => join(EXAMPLES, d)).filter((d) => existsSync(d)).flatMap(listPdfs)
  : existsSync(resolve(__dirname, '..', '..'))
    ? listPdfs(resolve(__dirname, '..', '..'))
    : []

/** Karekodu olmayan örnekler (bilgiler metin katmanından) */
const TEXT_ONLY = /^Gelen|^[123]\.pdf$/
/** Her sayfası ayrı (karekodlu) fatura olan PDF'ler: fatura sayısı */
const MULTI: Record<string, number> = { 'ödeal satış faturaları.pdf': 18 }

describe.skipIf(files.length === 0)('örnek PDF klasörü', () => {
  const results = new Map<string, { invoices: Invoice[]; problems: string[]; ms: number }>()

  it('tüm PDF\'leri okur', async () => {
    const env = await getNodeEngine()
    for (const f of files) {
      const t0 = performance.now()
      const scans = await scanPdf(new Uint8Array(readFileSync(f)), env)
      const res = invoicesFromScans(scans, { file: f, fileName: basename(f) }, '2026-09-23T00:00:00.000Z')
      results.set(basename(f), { ...res, ms: Math.round(performance.now() - t0) })
    }
    const outDir = resolve(__dirname, '.output')
    mkdirSync(outDir, { recursive: true })
    // İnceleme için ayrıntılı çıktı: tests/.output/samples.json
    writeFileSync(join(outDir, 'samples.json'), JSON.stringify(Object.fromEntries(results), null, 2), 'utf8')
    expect(results.size).toBe(files.length)
  })

  it('karekodlu faturaların hepsinde karekod okunur', () => {
    for (const [name, r] of results) {
      if (TEXT_ONLY.test(name)) continue
      expect(r.invoices.length, name).toBe(MULTI[name] ?? 1)
      for (const inv of r.invoices) expect(inv.source.kind, name).toBe('qr')
      expect(r.problems, name).toEqual([])
    }
  })

  it('Ödeal e-Arşiv: etiketi ve numarası ayrı satırda olan satıcının unvanı', () => {
    const r = results.get('ödeal satış faturaları.pdf')
    if (!r) return
    for (const inv of r.invoices) {
      expect([inv.seller.name, inv.seller.id], inv.no).toEqual([realValue('ÖRNEK SATICI'), realValue('10990012372')])
      expect([inv.buyer.name, inv.buyer.id], inv.no).toEqual(['Nihai Tüketici', '11111111111'])
    }
    expect(r.invoices.reduce((s, i) => s + i.payable, 0)).toBe(40200)
  })

  it('karekodsuz çok faturalı PDF metinden okunur', () => {
    const r = results.get('Gelen E-Arşivler.pdf')
    if (!r) return
    expect(r.invoices.map((i) => i.no)).toEqual(['GIB2026000000424', 'GIB2026000000016', 'GIB2026000000017', 'GIB2026000000163'])
    const tev = r.invoices[3]
    expect(tev.type).toBe('TEVKIFAT')
    expect(tev.withholding).toBe(550)
    expect(tev.payable).toBe(15950)
    expect(tev.seller.name).toBe('ENESBEY AYDIN')
    expect(r.invoices.every((i) => i.source.kind === 'text')).toBe(true)
  })

  it('karekodsuz tek faturalı e-Arşiv PDF\'leri metinden okunur (farklı şablonlar)', () => {
    const check = (file: string, no: string, date: string, vat: object[], payable: number, pages: number[], seller?: string) => {
      const r = results.get(file)
      if (!r) return undefined
      expect(r.problems, file).toEqual([])
      expect(r.invoices, file).toHaveLength(1)
      const inv = r.invoices[0]
      expect([inv.no, inv.date, inv.source.kind], file).toEqual([no, date, 'text'])
      expect(inv.vat, file).toEqual(vat)
      expect([inv.taxInclusive, inv.payable], file).toEqual([payable, payable])
      expect(inv.source.pages, file).toEqual(pages)
      expect(inv.seller.name, file).toBeTruthy()
      expect(inv.buyer.name, file).toBeTruthy()
      if (seller) expect(inv.seller.name, file).toBe(seller)
      expect(inv.issues.filter((i) => i.level === 'warn'), file).toEqual([])
      return inv
    }
    // GİB portalı şablonu
    check('1.pdf', 'GIB2026000000802', '2026-08-04', [{ rate: 10, base: 850.95, amount: 85.1 }], 936.05, [1])
    // n11 / Groupe SEB: "Hesaplanan GERÇEK USULDE KATMA DEĞER VERGİSİ(%20)", sipariş bilgileri satıcı bloğunun üstünde
    const seb = check('2.pdf', 'INI2026000262684', '2026-08-12', [{ rate: 20, base: 3020, amount: 604 }], 3624, [1, 2], 'GROUPE SEB İSTANBUL EV ALETLERİ TİC. A.Ş.')
    expect(seb?.otherTaxes).toBeUndefined()
    // hepsiburada: "Tarih:" etiketi, toplamlar metin katmanında en üstte, "KDV Matrahı (%20)"
    const hb = check('3.pdf', 'ECO2026000224563', '2026-08-17', [{ rate: 20, base: 832.5, amount: 166.5 }], 999, [1, 2], 'Aslan Ticaret Dayanıklı Tüketim Malları Limited Şirketi')
    expect(hb?.itemsText).toContain('Saklama Kabı')
    expect(hb?.itemsText).not.toContain('Kampanya')
  })

  it('tutar ve unvanlar doğru', () => {
    const find = (part: string) => [...results.entries()].find(([n]) => n.includes(part))?.[1].invoices[0]
    const osb = find('OSB2026000064596')!
    expect(osb.seller.name).toBe('ANKARA İVEDİK ORGANİZE SANAYİ BÖLGESİ YÖNETİM KURULU BAŞKANLIĞI')
    expect(osb.vat).toEqual([{ rate: 20, base: 459.18, amount: 91.84 }])
    const sbm = find('FT02026000000172')!
    expect(sbm.vat.map((v) => v.rate)).toEqual([20, 10, 1])
    expect(sbm.withholding).toBe(220)
    const ensa = find('ES02026001150272')!
    expect(ensa.otherTaxes).toBe(49.69)
    expect(ensa.rounding).toBe(0.83)
    expect(ensa.source.pages).toEqual([1, 2])
    expect(ensa.issues.filter((i) => i.level === 'warn')).toEqual([])
  })
})
