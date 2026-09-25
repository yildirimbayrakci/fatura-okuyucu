import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { assignClients, clientIndex } from '../src/core/categorize'
import { docKind, NOTARY_SCENARIO } from '../src/core/docTypes'
import { isValidTckn } from '../src/core/ids'
import { isNotaryPage, notaryToInvoice, parseNotaryReceipt } from '../src/core/notary'
import { invoicesFromScans, scanPdf } from '../src/core/pdfPipeline'
import { getNodeEngine } from './helpers/nodePdfEnv'
import { EXAMPLES } from './helpers/samples'

function tckn(first9: string): string {
  for (let i = 0; i < 100; i++) {
    const t = first9 + String(i).padStart(2, '0')
    if (isValidTckn(t)) return t
  }
  throw new Error('tckn')
}
const NOTARY_ID = tckn('246813579')
const PAYER_ID = '10000000146'

// Gerçek bir noter e-makbuzunun metin katmanı, sırası korunarak; ad, numara, ETTN ve belge no değiştirildi.
const LINES = `Yevmiye No
İşlem Adedi/Yaprak
18.08.2026
Mülkiyeti Muhafaza
NBS İşlem No :202608180000
0 / 0
1.037.557,00
825.000,00
0 :
: Tarih
Suret/Dayanak
D / 22025
HAYIR
ASIL ( TL ) SURET ( TL )
528,63
Kasko Bedeli
Satış Bedeli
TAHSİLAT NEV'İ TOPLAM ( TL )
Harç
Damga Değerli Kağıt
Noter Ücreti
528,63
A. Noter Harcı :
Tescil Belge Bedeli : 1.511,00 1.511,00
Darphane T.B. : 36,00 36,00
ARTES Tescil : 350,92 350,92
NAKİT: 0,00 KREDİ KARTI: 2.602,46 KDV : 175,91 TOPLAM : 2.602,46
1.547,00
D / 22025 KOD:4.11 Araç Satış Sözleşmesi (Kati- Mülk. Muhfz.) (ONY)
TL
Ikibinaltıyüziki Türk Lirası kırkaltı Kuruş.-
+900000000000
:
1.547,00
(1 Adet Yevmiye İçin)
T.C. Kimlik No
Tel
TL
2.602,46
${NOTARY_ID}
175,91
TL
AHMET ÖRNEK (${PAYER_ID})
ÖRNEK 1. NOTERLİĞİ
2.426,55
18.08.2026
879,55 879,55
TAHSİLAT NEV'İ Asıl için Örnek için TOPLAM
HARÇ
DAMGA VERGİSİ
DEĞ. KAĞIT BEDELİ
SAİR TAHSİLAT
TOPLAM
KDV
GENEL TOPLAM
Belge No 1112026000000001
ETTN 11111111-2222-4333-8444-555555555555
NOTERLİK E-MAKBUZU
Noter Adı Soyadı : NOTER ÖRNEK
E-imzalıdır`.split('\n')

const SRC = { kind: 'text' as const, file: 'C:/x/7.pdf', fileName: '7.pdf', importedAt: '2026-09-25T00:00:00.000Z' }

describe('noter makbuzu', () => {
  it('sayfayı tanır ve alanları okur (karışık metin sırasıyla)', () => {
    expect(isNotaryPage(LINES)).toBe(true)
    expect(isNotaryPage(['e-Arşiv Fatura', 'ETTN: ...'])).toBe(false)
    const n = parseNotaryReceipt(LINES)
    expect(n).toMatchObject({
      office: 'ÖRNEK 1. NOTERLİĞİ',
      notaryName: 'NOTER ÖRNEK',
      notaryId: NOTARY_ID,
      payerName: 'AHMET ÖRNEK',
      payerId: PAYER_ID,
      date: '2026-08-18',
      no: '1112026000000001',
      ettn: '11111111-2222-4333-8444-555555555555',
      journalNo: 'D / 22025',
      description: 'Araç Satış Sözleşmesi (Kati- Mülk. Muhfz.) (ONY)',
      total: 2602.46,
      vat: 175.91,
      vatRate: 20,
      vatBase: 879.55,
      payment: 'Kredi kartı',
    })
  })

  it('faturaya çevrilir: %20 KDV noter ücretine, KDV dışı kısım %0; alıcı mükellefin alışı olur', () => {
    const inv = notaryToInvoice(parseNotaryReceipt(LINES), SRC)!
    expect(inv).toMatchObject({
      key: '11111111-2222-4333-8444-555555555555',
      no: '1112026000000001',
      date: '2026-08-18',
      scenario: NOTARY_SCENARIO,
      seller: { id: NOTARY_ID, name: 'ÖRNEK 1. NOTERLİĞİ (NOTER ÖRNEK)' },
      buyer: { id: PAYER_ID, name: 'AHMET ÖRNEK' },
      lineTotal: 2426.55,
      taxInclusive: 2602.46,
      payable: 2602.46,
      vat: [
        { rate: 20, base: 879.55, amount: 175.91 },
        { rate: 0, base: 1547, amount: 0 },
      ],
    })
    expect(docKind(inv)).toBe('noter')
    expect(inv.issues.filter((i) => i.level === 'warn')).toEqual([])
    const [a] = assignClients(inv, clientIndex([{ id: 'm1', name: 'Ahmet', taxIds: [PAYER_ID] }]))
    expect(a).toEqual({ clientId: 'm1', direction: 'in' })
  })

  it('belge no ya da toplam yoksa fatura üretilmez', () => {
    expect(notaryToInvoice(parseNotaryReceipt(['NOTERLİK E-MAKBUZU', 'bozuk sayfa']), SRC)).toBeUndefined()
  })
})

// Örnek klasörü (proje içinde, depoya girmez): gerçek noter makbuzları
const DIR = resolve(EXAMPLES, 'notary receipt - makbuz')
const pdfs = existsSync(DIR) ? readdirSync(DIR).filter((f) => /\.pdf$/i.test(f)) : []

describe.skipIf(pdfs.length === 0)('noter makbuzu örnekleri', () => {
  it('her PDF tek bir tutarlı noter makbuzu verir', async () => {
    const env = await getNodeEngine()
    for (const f of pdfs) {
      const scans = await scanPdf(new Uint8Array(readFileSync(join(DIR, f))), env)
      const { invoices, problems } = invoicesFromScans(scans, { file: join(DIR, f), fileName: f }, SRC.importedAt)
      expect(problems, f).toEqual([])
      expect(invoices, f).toHaveLength(1)
      const inv = invoices[0]
      expect(inv.scenario, f).toBe(NOTARY_SCENARIO)
      expect(inv.issues.filter((i) => i.level === 'warn'), f).toEqual([])
      expect(inv.buyer.id, f).toMatch(/^\d{10,11}$/)
      const vat = inv.vat.reduce((s, v) => s + v.amount, 0)
      expect(Math.abs(inv.lineTotal + vat - inv.payable), f).toBeLessThan(0.01)
    }
  })
})
