// Gerçek örnek PDF'ler üzerinde uçtan uca okuma testi (klasör yoksa atlanır).

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { invoicesFromScans, scanPdf } from '../src/core/pdfPipeline'
import type { Invoice } from '../src/core/types'
import { getNodeEngine } from './helpers/nodePdfEnv'
import { EXAMPLES } from './helpers/samples'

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
      if (name.startsWith('Gelen')) continue
      expect(r.invoices.length, name).toBe(1)
      expect(r.invoices[0].source.kind, name).toBe('qr')
      expect(r.problems, name).toEqual([])
    }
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
