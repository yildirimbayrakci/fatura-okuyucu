import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { assignClients, clientIndex } from '../src/core/categorize'
import { normalizeDb } from '../src/core/db'
import { docKind, SMM_SCENARIO } from '../src/core/docTypes'
import { isValidTckn, isValidVkn } from '../src/core/ids'
import { invoicesFromScans, readPdf, scanPdf } from '../src/core/pdfPipeline'
import { invoicesFromSmmXml, isSmmPage, isSmmXml, parseSmmQr, parseSmmText, parseSmmXml, smmToInvoice } from '../src/core/smm'
import { invoiceFromUbl } from '../src/core/build'
import { parseUblXml } from '../src/core/ubl'
import type { Invoice, InvoiceSource } from '../src/core/types'
import { getNodeEngine } from './helpers/nodePdfEnv'
import { EXAMPLES } from './helpers/samples'

function validId(first9: string, check: (s: string) => boolean, len: number): string {
  for (let i = 0; i < 10 ** (len - 9); i++) {
    const t = first9 + String(i).padStart(len - 9, '0')
    if (check(t)) return t
  }
  throw new Error('id')
}
// Uydurma numaralar (kontrol haneleri geçerli)
const LAWYER = validId('135792468', isValidTckn, 11)
const PERSON = validId('246801357', isValidTckn, 11)
const COMPANY = validId('123456789', isValidVkn, 10)

const SRC: InvoiceSource = { kind: 'xml', file: 'C:/x/makbuz.xml', fileName: 'makbuz.xml', importedAt: '2026-09-25T00:00:00.000Z' }
const warns = (inv: Invoice) => inv.issues.filter((i) => i.level === 'warn').map((i) => i.msg)

const vergi = (code: string, base: string, amount: string, rate?: string) =>
  `<vergi><matrah>${base}</matrah><vergiKodu>${code}</vergiKodu><vergiTutari>${amount}</vergiTutari>${rate ? `<vergiOrani>${rate}</vergiOrani>` : ''}</vergi>`

/** GİB e-SMM XML'i (PDF'lere gömülen biçim); başlıktaki oranlar gerçek örneklerdeki gibi 0.0 */
function smmXml(o: { no: string; ettn: string; gross: string; payable: string; head: string; items: string; buyer: string }): string {
  return `<?xml version="1.0" encoding="UTF-8"?><eArsivVeri><baslik><mukellef><tckn>${LAWYER}</tckn><Name> AV. ÖRNEK AVUKAT</Name></mukellef><hazirlayan><vkn>1111111111</vkn></hazirlayan></baslik>
<serbestMeslekMakbuz><makbuzNo>${o.no}</makbuzNo><ETTN>${o.ettn}</ETTN><belgeTarihi>2026-07-21</belgeTarihi><belgeZamani>09:41:00</belgeZamani>
<toplamTutar>${o.gross}</toplamTutar><odenecekTutar>${o.payable}</odenecekTutar><paraBirimi>TRY</paraBirimi><vergiBilgisi>${o.head}</vergiBilgisi>
<aliciBilgileri>${o.buyer}</aliciBilgileri><malHizmetBilgisi>${o.items}</malHizmetBilgisi>
<notlar><notlar><not>Yalnız #Örnek TL#</not></notlar><notlar><not>Dava takibi ücretidir.</not></notlar></notlar></serbestMeslekMakbuz></eArsivVeri>`
}

// Stopajlı, tevkifatsız; alıcı gerçek kişi
const XML_STOPAJ = smmXml({
  no: 'ABC2026000000021',
  ettn: '11111111-2222-4333-8444-555555555555',
  gross: '45500.00',
  payable: '45500.00',
  head: vergi('0015', '45500.00', '9100.00', '0.0') + vergi('0003', '45500.00', '9100.00', '0.0') + vergi('9015', '9100.00', '0.00'),
  items: `<malHizmet><ad>Avukatlık Hizmeti</ad><vergiBilgisi>${vergi('0015', '45500.00', '9100.00', '20.00')}${vergi('0003', '45500.00', '9100.00', '20.00')}${vergi('9015', '9100.00', '0.00')}</vergiBilgisi><burutUcret>45500.00</burutUcret></malHizmet>`,
  buyer: `<gercekKisi><tckn>${PERSON}</tckn><adiSoyadi>ÖRNEK KİŞİ</adiSoyadi></gercekKisi>`,
})

// Stopajsız (alıcı nihai tüketici): tahsilat = brüt + KDV
const XML_NO_STOPAJ = smmXml({
  no: 'ABC2026000000025',
  ettn: '11111111-2222-4333-8444-666666666666',
  gross: '30000.00',
  payable: '36000.00',
  head: vergi('0015', '30000.00', '6000.00', '0.0') + vergi('0003', '30000.00', '0.00') + vergi('9015', '6000.00', '0.00'),
  items: `<malHizmet><ad>Avukatlık Hizmeti</ad><vergiBilgisi>${vergi('0015', '30000.00', '6000.00', '20.00')}${vergi('0003', '30000.00', '0.0')}${vergi('9015', '6000.00', '0.00')}</vergiBilgisi><burutUcret>30000.00</burutUcret></malHizmet>`,
  buyer: `<gercekKisi><tckn>${PERSON}</tckn><adiSoyadi>ÖRNEK KİŞİ</adiSoyadi></gercekKisi>`,
})

// Stopaj + KDV tevkifatı (5/10), %10 KDV, iki kalem; alıcı tüzel kişi
const XML_TEVKIFAT = smmXml({
  no: 'ABC2026000000034',
  ettn: '11111111-2222-4333-8444-777777777777',
  gross: '45545.45',
  payable: '38713.63',
  head: vergi('0015', '45545.45', '4554.55', '0.0') + vergi('0003', '45545.45', '9109.09', '0.0') + vergi('9015', '4554.55', '2277.28', '0.0'),
  items:
    `<malHizmet><ad>Adli Yardım Hizmeti</ad><vergiBilgisi>${vergi('0015', '4636.36', '463.64', '10.00')}${vergi('0003', '4636.36', '927.27', '20.00')}${vergi('9015', '463.64', '231.82', '50.00')}</vergiBilgisi><burutUcret>4636.36</burutUcret></malHizmet>` +
    `<malHizmet><ad>Adli Yardım Hizmeti</ad><vergiBilgisi>${vergi('0015', '40909.09', '4090.91', '10.00')}${vergi('0003', '40909.09', '8181.82', '20.00')}${vergi('9015', '4090.91', '2045.46', '50.00')}</vergiBilgisi><burutUcret>40909.09</burutUcret></malHizmet>`,
  buyer: `<tuzelKisi><vkn>${COMPANY}</vkn><unvan>ÖRNEK BAROSU</unvan></tuzelKisi>`,
})

// Gerçek bir e-SMM PDF'inin metin katmanı (satır sırası korunarak); ad, numara ve ETTN değiştirildi.
const TEXT = `Belge Numarası: ABC2026000000034
Düzenleme Tarihi: 21-07-2026
Düzenleme Saati: 09:41:00
DÜZENLEYEN
AV. ÖRNEK AVUKAT
Örnek Mahallesi 1. Cadde 1/1
Çankaya/ANKARA
Vergi Dairesi: Maltepe
TCKN:${LAWYER}
E-Posta: ornek@example.com
e-Serbest
Meslek Makbuzu
ALICI BİLGİLERİ
ÖRNEK BAROSU
Adliye Sarayı Sıhhiye/ANKARA
ANKARA TÜRKİYE
VKN:${COMPANY}
ETTN: 11111111-2222-4333-8444-777777777777
Sıra
No Ücretin Ne için Alındığı Brüt Ücret G.V. Stopaj
Oranı % Net Ücret KDV Oranı % KDV Tevkifat
Oranı % Net Tahsilat
1 Adli Yardım Hizmeti 4.636,36 TL %20,00 3.709,09 TL %10,00 %50,00 3.940,91 TL
2 Adli Yardım Hizmeti 40.909,09 TL %20,00 32.727,27 TL %10,00 %50,00 34.772,72 TL
Brüt Ücret Tutarı 45.545,45 TL
KDV Tutarı 4.554,55 TL
G.V Stopaj Tutarı 9.109,09 TL
Net Ücret Tutarı 36.436,36 TL
KDV Tevkifatı Tutarı 2.277,28 TL
Tahsil Edilen KDV Tutarı 2.277,27 TL
Net Tutar 38.713,63 TL
Yalnız #OtuzSekizBinYediYüzOnÜç TL AltmışÜç Kuruş#
ANKARA 1. AİLE MAHKEMESİ 2026/1 - ÖRNEK DAVA`.split('\n')

const SHORT_QR = `{"tur":"e-SMM","ETTN":"11111111-2222-4333-8444-777777777777","no":"ABC2026000000034","tarih":" 21-07-2026","net":"36.436,36","tahsilat":"38.713,63","VKNTCKN":"${LAWYER}"}`

describe('e-SMM XML', () => {
  it('tanınır; iptal / itiraz kayıtları ve UBL faturası e-SMM sayılmaz', () => {
    expect(isSmmXml(XML_STOPAJ)).toBe(true)
    expect(isSmmXml('<eArsivVeri><serbestMeslekMakbuzIptal><makbuzNo>X</makbuzNo></serbestMeslekMakbuzIptal></eArsivVeri>')).toBe(false)
    expect(isSmmXml('<Invoice><cbc:ID>ABC2026000000001</cbc:ID></Invoice>')).toBe(false)
  })

  it('stopajlı makbuz: tahsilat = brüt + KDV − stopaj, uyarı yok', () => {
    const [inv] = invoicesFromSmmXml(XML_STOPAJ, SRC)
    expect(inv).toMatchObject({
      key: '11111111-2222-4333-8444-555555555555',
      no: 'ABC2026000000021',
      date: '2026-07-21',
      scenario: SMM_SCENARIO,
      seller: { id: LAWYER, name: 'AV. ÖRNEK AVUKAT' },
      buyer: { id: PERSON, name: 'ÖRNEK KİŞİ' },
      lineTotal: 45500,
      vat: [{ rate: 20, base: 45500, amount: 9100 }],
      taxInclusive: 54600,
      incomeTaxWithholding: 9100,
      payable: 45500,
    })
    expect(inv.withholding).toBeUndefined()
    expect(inv.rounding).toBeUndefined()
    expect(inv.otherTaxes).toBeUndefined()
    expect(warns(inv)).toEqual([])
    expect(inv.itemsText).toBe('Avukatlık Hizmeti | Dava takibi ücretidir.')
    expect(docKind(inv)).toBe('smm')
  })

  it('stopajsız makbuz', () => {
    const [inv] = invoicesFromSmmXml(XML_NO_STOPAJ, SRC)
    expect(inv).toMatchObject({ lineTotal: 30000, taxInclusive: 36000, payable: 36000, vat: [{ rate: 20, base: 30000, amount: 6000 }] })
    expect(inv.incomeTaxWithholding).toBeUndefined()
    expect(inv.withholding).toBeUndefined()
    expect(warns(inv)).toEqual([])
  })

  it('stopaj + KDV tevkifatı, iki kalem, tüzel kişi alıcı', () => {
    const [inv] = invoicesFromSmmXml(XML_TEVKIFAT, SRC)
    expect(inv).toMatchObject({
      buyer: { id: COMPANY, name: 'ÖRNEK BAROSU' },
      lineTotal: 45545.45,
      vat: [{ rate: 10, base: 45545.45, amount: 4554.55 }],
      taxInclusive: 50100,
      incomeTaxWithholding: 9109.09,
      withholding: 2277.28,
      payable: 38713.63,
    })
    expect(inv.lines).toHaveLength(2)
    expect(inv.lines?.[1]).toMatchObject({ name: 'Adli Yardım Hizmeti', amount: 40909.09, vatRate: 10, vatAmount: 4090.91 })
    expect(warns(inv)).toEqual([])
    expect(inv.issues.some((i) => /fatura tipi/.test(i.msg))).toBe(false)
  })

  it('mükellef: düzenleyen avukat için satış, hizmet alan için alış', () => {
    const [inv] = invoicesFromSmmXml(XML_TEVKIFAT, SRC)
    const ix = clientIndex([
      { id: 'avukat', name: 'Avukat', taxIds: [LAWYER] },
      { id: 'baro', name: 'Baro', taxIds: [COMPANY] },
    ])
    expect(assignClients(inv, ix)).toEqual(
      expect.arrayContaining([
        { clientId: 'avukat', direction: 'out' },
        { clientId: 'baro', direction: 'in' },
      ]),
    )
  })

  it('rapor biçiminde birden çok makbuz', () => {
    const two = XML_STOPAJ.replace('</eArsivVeri>', '') + /<serbestMeslekMakbuz>[\s\S]*<\/serbestMeslekMakbuz>/.exec(XML_NO_STOPAJ)![0] + '</eArsivVeri>'
    expect(parseSmmXml(two).map((d) => d.no)).toEqual(['ABC2026000000021', 'ABC2026000000025'])
  })

  it('stopaj alanı veritabanında korunur', () => {
    const [inv] = invoicesFromSmmXml(XML_STOPAJ, SRC)
    const db = normalizeDb({ version: 1, invoices: [inv], categories: [], settings: { clients: [], parties: {} } })
    expect(db.invoices[0].incomeTaxWithholding).toBe(9100)
    expect(db.invoices[0].scenario).toBe(SMM_SCENARIO)
  })
})

describe('e-SMM karekod ve PDF metni', () => {
  it('kısa karekod (tur: e-SMM, Türkçe tutarlar)', () => {
    expect(parseSmmQr(SHORT_QR)).toEqual({
      ettn: '11111111-2222-4333-8444-777777777777',
      no: 'ABC2026000000034',
      date: '2026-07-21',
      netFee: 36436.36,
      payable: 38713.63,
      sellerId: LAWYER,
    })
  })

  it('GİB standardı karekod', () => {
    const raw = JSON.stringify({
      vkntckn: LAWYER,
      avkntckn: COMPANY,
      tarih: '2026-07-21',
      no: 'ABC2026000000034',
      ettn: '11111111-2222-4333-8444-777777777777',
      parabirimi: 'TRY',
      brutucret: '45545.45',
      tahsilkdv: '2277.27',
      kdvtevkifat: '2277.28',
      gvstopaj: '9109.09',
      kdvtutari: '4554.55',
      netucret: '36436.36',
      tahsilat: '38713.63',
    })
    expect(parseSmmQr(raw)).toMatchObject({ sellerId: LAWYER, buyerId: COMPANY, gross: 45545.45, vatTotal: 4554.55, stopaj: 9109.09, withholding: 2277.28, payable: 38713.63 })
  })

  it('fatura karekodu e-SMM sayılmaz', () => {
    expect(parseSmmQr(`{"vkntckn":"${COMPANY}","avkntckn":"${PERSON}","senaryo":"EARSIVFATURA","tip":"SATIS","no":"ABC2026000000001","ettn":"x"}`)).toBeUndefined()
  })

  it('metin katmanı', () => {
    expect(isSmmPage(TEXT)).toBe(true)
    const d = parseSmmText(TEXT)
    expect(d).toMatchObject({
      no: 'ABC2026000000034',
      date: '2026-07-21',
      ettn: '11111111-2222-4333-8444-777777777777',
      seller: { id: LAWYER, name: 'AV. ÖRNEK AVUKAT' },
      buyer: { id: COMPANY, name: 'ÖRNEK BAROSU' },
      gross: 45545.45,
      vatTotal: 4554.55,
      stopaj: 9109.09,
      withholding: 2277.28,
      netFee: 36436.36,
      payable: 38713.63,
      vat: [{ rate: 10, base: 45545.45, amount: 4554.55 }],
      notes: ['ANKARA 1. AİLE MAHKEMESİ 2026/1 - ÖRNEK DAVA'],
    })
    expect(d.lines.map((l) => [l.amount, l.vatRate])).toEqual([
      [4636.36, 10],
      [40909.09, 10],
    ])
    const inv = smmToInvoice(d, { ...SRC, kind: 'text' })!
    expect(inv).toMatchObject({ taxInclusive: 50100, payable: 38713.63, incomeTaxWithholding: 9109.09, withholding: 2277.28 })
    expect(warns(inv)).toEqual([])
  })

  it('stopajsız satır (stopaj oranı sütunu boş)', () => {
    const lines = TEXT.map((l) =>
      l.startsWith('1 ')
        ? '1 Avukatlık Hizmeti 2.825,87 TL 2.825,87 TL %20,00 3.391,04 TL'
        : l.startsWith('2 ')
          ? ''
          : l,
    )
    expect(parseSmmText(lines).lines).toEqual([{ name: 'Avukatlık Hizmeti', amount: 2825.87, vatRate: 20 }])
  })

  it('birkaç satıra bölünmüş kalem açıklaması', () => {
    const at = TEXT.findIndex((l) => l.startsWith('1 '))
    const lines = [
      ...TEXT.slice(0, at),
      '1',
      'Asliye mahkemelerinde takip edilen',
      'davalar için 37.500,00 TL 37.500,00 TL %20,00 45.000,00 TL',
      ...TEXT.slice(at + 2),
    ]
    expect(parseSmmText(lines).lines).toEqual([{ name: 'Asliye mahkemelerinde takip edilen davalar için', amount: 37500, vatRate: 20 }])
  })

  it('sayfa taraması: kısa karekod + metin birlikte tek e-SMM verir', () => {
    const { invoices, problems } = invoicesFromScans([{ page: 1, lines: TEXT, codes: [SHORT_QR] }], { file: 'C:/x/a.pdf', fileName: 'a.pdf' }, SRC.importedAt)
    expect(problems).toEqual([])
    expect(invoices).toHaveLength(1)
    expect(invoices[0]).toMatchObject({ scenario: SMM_SCENARIO, source: { kind: 'qr', pages: [1] }, payable: 38713.63, incomeTaxWithholding: 9109.09 })
    expect(warns(invoices[0])).toEqual([])
  })
})

describe('UBL stopajı', () => {
  it('WithholdingTaxTotal içindeki 0003 kodu KDV tevkifatı değil stopajdır', () => {
    const xml = `<Invoice xmlns:cbc="c" xmlns:cac="a"><cbc:ID>ABC2026000000009</cbc:ID><cbc:IssueDate>2026-07-01</cbc:IssueDate>
<cbc:ProfileID>EARSIVFATURA</cbc:ProfileID><cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode>
<cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="TCKN">${LAWYER}</cbc:ID></cac:PartyIdentification></cac:Party></cac:AccountingSupplierParty>
<cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">${COMPANY}</cbc:ID></cac:PartyIdentification></cac:Party></cac:AccountingCustomerParty>
<cac:TaxTotal><cbc:TaxAmount>2000</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount>10000</cbc:TaxableAmount><cbc:TaxAmount>2000</cbc:TaxAmount><cbc:Percent>20</cbc:Percent><cac:TaxCategory><cac:TaxScheme><cbc:TaxTypeCode>0015</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>
<cac:WithholdingTaxTotal><cbc:TaxAmount>2000</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount>10000</cbc:TaxableAmount><cbc:TaxAmount>2000</cbc:TaxAmount><cbc:Percent>20</cbc:Percent><cac:TaxCategory><cac:TaxScheme><cbc:TaxTypeCode>0003</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:WithholdingTaxTotal>
<cac:LegalMonetaryTotal><cbc:LineExtensionAmount>10000</cbc:LineExtensionAmount><cbc:TaxInclusiveAmount>12000</cbc:TaxInclusiveAmount><cbc:PayableAmount>10000</cbc:PayableAmount></cac:LegalMonetaryTotal></Invoice>`
    const inv = invoiceFromUbl(parseUblXml(xml)[0], SRC)
    expect(inv.incomeTaxWithholding).toBe(2000)
    expect(inv.withholding).toBeUndefined()
    expect(warns(inv)).toEqual([])
  })
})

// Örnek klasörü (proje içinde, depoya girmez): gerçek e-SMM PDF'leri (içlerinde e-SMM XML'i gömülü)
const DIR = resolve(EXAMPLES, 'e-smm')
const pdfs = existsSync(DIR) ? readdirSync(DIR).filter((f) => /\.pdf$/i.test(f)) : []

describe.skipIf(pdfs.length === 0)('e-SMM örnekleri', () => {
  it('gömülü XML ve sayfa (karekod + metin) aynı tutarları verir', async () => {
    const env = await getNodeEngine()
    const ref = (f: string) => ({ file: join(DIR, f), fileName: f })
    for (const f of pdfs) {
      const bytes = new Uint8Array(readFileSync(join(DIR, f)))
      const fromXml = await readPdf(bytes, env, ref(f), SRC.importedAt)
      expect(fromXml.problems, f).toEqual([])
      expect(fromXml.invoices, f).toHaveLength(1)
      const x = fromXml.invoices[0]
      expect(x.source, f).toMatchObject({ kind: 'xml', pages: [1] })
      expect(x.scenario, f).toBe(SMM_SCENARIO)
      expect(warns(x), f).toEqual([])
      expect(x.buyer.id, f).toMatch(/^\d{10,11}$/)
      const vat = x.vat.reduce((s, v) => s + v.amount, 0)
      expect(Math.abs(x.lineTotal + vat - (x.incomeTaxWithholding ?? 0) - (x.withholding ?? 0) - x.payable), f).toBeLessThan(0.01)

      // Aynı PDF'in yalnız sayfa okuması (XML'i olmayan entegratörler için)
      const page = invoicesFromScans(await scanPdf(bytes, env), ref(f), SRC.importedAt)
      expect(page.problems, f).toEqual([])
      const p = page.invoices[0]
      expect(warns(p), f).toEqual([])
      for (const k of ['key', 'no', 'date', 'lineTotal', 'taxInclusive', 'payable', 'withholding', 'incomeTaxWithholding', 'vat'] as const) {
        expect(p[k], `${f} ${k}`).toEqual(x[k])
      }
      expect(p.seller.id, f).toBe(x.seller.id)
      expect(p.buyer.id, f).toBe(x.buyer.id)
    }
  }, 600_000)
})
