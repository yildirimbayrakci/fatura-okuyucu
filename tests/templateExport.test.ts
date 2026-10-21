import { describe, expect, it } from 'vitest'
import { finalizeInvoice } from '../src/core/build'
import { CONVERTERS } from '../src/core/convert'
import { emptyDb } from '../src/core/db'
import { NOTARY_SCENARIO } from '../src/core/docTypes'
import { RECEIPT_SCENARIO } from '../src/core/receipt/toInvoice'
import { buildRows } from '../src/core/report'
import { buildTemplateExport, templateDocCode, templateExportFileName } from '../src/core/templateExport'
import type { Db, Invoice } from '../src/core/types'

const ME = '1270705309'
const S1 = '0690043212'
const S2 = '3350432123'
const C1 = '6311997497'

const GIDER = CONVERTERS.find((c) => c.id === 'isletme-gider')!
const SATIS = CONVERTERS.find((c) => c.id === 'isletme-satis')!

let n = 0
function inv(p: Partial<Invoice>): Invoice {
  n++
  // Toplamlar KDV satırlarından (tutarsızlık "diğer vergiler" sayılmasın)
  const vat = p.vat ?? [{ rate: 20, base: 1000, amount: 200 }]
  const lineTotal = vat.reduce((s, v) => s + v.base, 0)
  const taxInclusive = lineTotal + vat.reduce((s, v) => s + v.amount, 0)
  return finalizeInvoice({
    key: `k${n}`,
    no: `ABC2026${String(n).padStart(9, '0')}`,
    date: '2026-07-10',
    type: 'SATIS',
    scenario: 'TICARIFATURA',
    currency: 'TRY',
    seller: { id: S1, name: 'Deniz A.Ş.' },
    buyer: { id: ME, name: 'BİZ' },
    lineTotal,
    vat,
    taxInclusive,
    payable: taxInclusive,
    source: { kind: 'qr', file: 'a.pdf', fileName: 'a.pdf', importedAt: '' },
    issues: [],
    ...p,
  })
}

function sale(p: Partial<Invoice> = {}): Invoice {
  return inv({ seller: { id: ME, name: 'BİZ' }, buyer: { id: C1, name: 'AHMET CAN DEMİR' }, scenario: 'EARSIVFATURA', ...p })
}

function db(invoices: Invoice[]): Db {
  const d = emptyDb()
  d.invoices = invoices
  d.settings.clients = [{ id: 'm1', name: 'BİZ', taxIds: [ME] }]
  return d
}

function col(sheet: { columns: { header: string }[]; rows: unknown[][] }, header: string) {
  const i = sheet.columns.findIndex((c) => c.header === header)
  expect(i).toBeGreaterThanOrEqual(0)
  return sheet.rows.map((r) => r[i])
}

describe('Belgeler › Excel: dönüştürücü şablonları', () => {
  it('BELGE TÜRÜ: e-Fatura EFAT, e-Arşiv EAFAT, diğer belgeler bilinmiyor', () => {
    expect(templateDocCode({ scenario: 'TICARIFATURA' })).toBe('EFAT')
    expect(templateDocCode({ scenario: 'EARSIVFATURA' })).toBe('EAFAT')
    expect(templateDocCode({ scenario: RECEIPT_SCENARIO })).toBeNull()
    expect(templateDocCode({ scenario: NOTARY_SCENARIO })).toBeNull()
  })

  it('menü adı "… Şablonu", önerilen dosya adı "… Raporu GG_AA_YYYY" (kayıt günü)', () => {
    expect(CONVERTERS.map((c) => c.exportName)).toEqual(['İşletme Gider Şablonu', 'İşletme Satışlar Şablonu'])
    const day = new Date(2026, 8, 7)
    expect(templateExportFileName(GIDER, day)).toBe('İşletme Gider Raporu 07_09_2026')
    expect(templateExportFileName(SATIS, day)).toBe('İşletme Satışlar Raporu 07_09_2026')
  })

  it('Mal Alış - Gider: yalnız alışlar, oran başına satır, açıklamaya göre sıralı; satışlar sayılır', () => {
    const rows = buildRows(
      db([
        inv({ no: 'A1', vat: [{ rate: 20, base: 100, amount: 20 }, { rate: 10, base: 50, amount: 5 }] }),
        inv({ no: 'A2', seller: { id: S2, name: 'Çınar Ltd' }, date: '2026-07-05', scenario: 'EARSIVFATURA' }),
        sale({ no: 'S1' }),
      ]),
    )
    const r = buildTemplateExport(GIDER, rows)
    expect(r.docs).toBe(2)
    expect(r.otherSide).toBe(1)
    expect(r.unknownSide).toBe(0)
    expect(r.clients).toBe(1)
    expect(r.period).toBe('2026-07')
    expect(col(r.sheet, 'AÇIKLAMA')).toEqual(['Çınar Ltd', 'Deniz A.Ş.', 'Deniz A.Ş.'])
    expect(col(r.sheet, 'BELGE NO')).toEqual(['A2', 'A1', 'A1'])
    expect(col(r.sheet, 'BELGE TÜRÜ')).toEqual(['EAFAT', 'EFAT', 'EFAT'])
    expect(col(r.sheet, 'TCK/VKN')).toEqual([S2, S1, S1])
    expect(col(r.sheet, 'TARİH')).toEqual(['05-07-2026', '10-07-2026', '10-07-2026'])
    expect(col(r.sheet, 'KDV ORANI')).toEqual([20, 10, 20])
    expect(col(r.sheet, 'ALINAN MAL BEDELİ')).toEqual([1000, 50, 100])
    expect(col(r.sheet, 'İNDİRİLECEK KDV')).toEqual([200, 5, 20])
    expect(r.totals).toEqual([
      { rate: 10, base: 50, vat: 5 },
      { rate: 20, base: 1100, vat: 220 },
    ])
    expect(r.issues).toEqual([])
    // Başlıklar dönüştürücünün şablonuyla aynı
    expect(r.sheet.columns.map((c) => c.header)).toEqual(GIDER.build([]).sheet.columns.map((c) => c.header))
  })

  it('DBS gider kayıt türü kalemlerden: kargo / komisyon / reklam / platform hizmet bedeli, birden çok çeşit "Diğer"', () => {
    const line = (name: string) => ({ name, amount: 100 })
    const rows = buildRows(
      db([
        inv({ no: 'K1', lines: [line('KARGO BEDELİ')] }),
        inv({ no: 'K2', lines: [line('Komisyon Faturası'), line('Komisyon (iade düzeltme)')] }),
        inv({ no: 'K3', lines: [line('Reklam Hizmet Bedeli')] }),
        inv({ no: 'K4', lines: [line('Platform Hizmet Bedeli')] }),
        inv({ no: 'K5', lines: [line('Kargo Bedeli'), line('KOMİSYON'), line('Platform Hizmet Bedeli')] }),
        // PDF'ten okunan kalem metni; belge notundaki "Kargo Çıkış Kodu" sayılmaz
        inv({ no: 'K6', itemsText: 'Bluetooth Kulaklık | Kargo Hizmeti', note: 'x' }),
        inv({ no: 'K7', lines: [line('Bluetooth Kulaklık')], note: 'Kargo Çıkış Kodu: 408-0249500' }),
      ]),
    )
    const r = buildTemplateExport(GIDER, rows)
    const at = (no: string, h: string) => col(r.sheet, h)[col(r.sheet, 'BELGE NO').indexOf(no)]
    const sub = (no: string) => at(no, 'DBS GİDER\nKAYIT ALT TÜRÜ')
    expect(sub('K1')).toBe('Kargo ve Posta Giderleri ( GVK 40/1)')
    expect(sub('K2')).toBe('Komisyon Giderleri ( GVK 40/1)')
    expect(sub('K3')).toBe('İnternet Reklam Hizmet Alım Giderleri (GVK 40/1)')
    expect(sub('K4')).toBe('Diğer Hizmet Giderleri ( GVK 40/1 )')
    expect(sub('K5')).toBe('Diğer Hizmet Giderleri ( GVK 40/1 )')
    expect(sub('K6')).toBe('Kargo ve Posta Giderleri ( GVK 40/1)')
    expect(sub('K7')).toBeNull()
    for (const no of ['K1', 'K2', 'K3', 'K4', 'K5', 'K6']) expect(at(no, 'DBS GİDER\nKAYIT TÜRÜ')).toBe('İndirilecek Giderler (GVK Md. 40)')
    expect(at('K7', 'DBS GİDER\nKAYIT TÜRÜ')).toBeNull()
    // Kurala uymayan kalem de olan fatura uyarılır
    expect(r.issues.map((i) => i.no)).toEqual(['K6'])
    expect(r.issues[0].text).toContain('Bluetooth Kulaklık')
    // Dönüştürücünün kaynağında (entegratör listesi) kalem yok: boş
    expect(col(GIDER.build([{ row: 1, no: 'X', type: 'Satış', party: { taxId: S1, name: 'Kargo A.Ş.' }, lines: [{ rate: 20, base: 1, vat: 0.2 }] }]).sheet, 'DBS GİDER\nKAYIT TÜRÜ')).toEqual([null])
  })

  it('uyarılar: fiş (kod yok, kontrol edilmemiş), tevkifat, döviz, tarihsiz, iade; tutarsız belge yazılmaz', () => {
    const rows = buildRows(
      db([
        inv({ no: 'F1', scenario: RECEIPT_SCENARIO, type: 'FIS', buyer: { id: '' }, clientId: 'm1', vat: [{ rate: 10, base: 100, amount: 10 }] }),
        inv({ no: 'T1', type: 'TEVKIFAT', withholding: 100, payable: 1100 }),
        inv({ no: 'U1', currency: 'USD' }),
        inv({ no: 'D1', date: '' }),
        inv({ no: 'I1', type: 'IADE' }),
        inv({ no: 'Z1', vat: [] }),
      ]),
    )
    const r = buildTemplateExport(GIDER, rows)
    expect(r.docs).toBe(5)
    expect(r.empty).toBe(1)
    const text = (no: string) => r.issues.filter((i) => i.no === no).map((i) => i.text)
    expect(text('F1')).toEqual(['Fiş: BELGE TÜRÜ kodu bilinmiyor, boş bırakıldı', 'Fotoğraftan okundu, henüz kontrol edilmedi'])
    expect(text('T1').some((t) => t.startsWith('Tevkifatlı fatura'))).toBe(true)
    expect(text('U1')).toEqual(['USD belgesi: tutarlar USD cinsinden yazıldı (kur yok)'])
    expect(text('D1')).toEqual(['Tarihsiz belge: tarih boş bırakıldı'])
    expect(text('I1')).toEqual(['Fatura tipi "IADE": iade faturası, alış olarak yazıldı'])
    expect(text('Z1')).toEqual(['Tutar yok: yazılmadı'])
    const i = r.sheet.rows.findIndex((row) => row.includes('F1'))
    expect(col(r.sheet, 'BELGE TÜRÜ')[i]).toBeNull()
    expect(col(r.sheet, 'TARİH')[r.sheet.rows.findIndex((row) => row.includes('D1'))]).toBeNull()
  })

  it('SATIŞLAR EARŞİV: yalnız satışlar, tarih sırası, nihai tüketici / VKN, e-Fatura EFAT, istisna ihracat', () => {
    const rows = buildRows(
      db([
        sale({ no: 'S2', date: '2026-07-20', buyer: { id: '11111111111', name: 'AHMET CAN DEMİR' } }),
        sale({ no: 'S1', date: '2026-07-02', scenario: 'TICARIFATURA', buyer: { id: C1, name: 'MÜŞTERİ A.Ş.' } }),
        sale({ no: 'S3', date: '2026-07-25', type: 'ISTISNA', scenario: 'IHRACAT', vat: [{ rate: 0, base: 500, amount: 0 }], buyer: { id: '4840847211', name: 'FOREIGN LTD' } }),
        inv({ no: 'A1' }),
      ]),
    )
    const r = buildTemplateExport(SATIS, rows)
    expect(r.docs).toBe(3)
    expect(r.otherSide).toBe(1)
    expect(col(r.sheet, 'BELGE NO')).toEqual(['S1', 'S2', 'S3'])
    expect(col(r.sheet, 'BELGE TÜRÜ')).toEqual(['EFAT', 'EAFAT', 'EFAT'])
    expect(col(r.sheet, 'TCK/VKN')).toEqual([C1, null, '4840847211'])
    expect(col(r.sheet, 'NİHAİ TÜK.\nSATIŞ')).toEqual(['HAYIR', 'EVET', 'HAYIR'])
    // Adı / Soyadı yalnız nihai tüketicide (gerçek VKN/TCKN'li alıcıda boş)
    expect(col(r.sheet, 'ADI')).toEqual([null, 'AHMET CAN', null])
    expect(col(r.sheet, 'SOYADI')).toEqual([null, 'DEMİR', null])
    expect(col(r.sheet, 'HESAP KODU')).toEqual([null, null, null])
    expect(col(r.sheet, 'HESAP ADI')).toEqual([null, null, null])
    expect(col(r.sheet, 'İST./İAD. KODU')).toEqual([null, null, '301'])
    expect(col(r.sheet, 'SATILAN MAL BEDELİ')).toEqual([1000, 1000, 500])
    // e-Faturada "alıcının VKN'si var" bilgisi verilmez; ihracat uyarılır
    expect(r.issues.map((i) => i.no)).toEqual(['S3'])
    expect(r.issues[0].text).toContain('ihracat')
  })

  it('atanmamış belge (yönü belli değil) yazılmaz; birden çok mükellef sayılır', () => {
    const d = db([inv({ no: 'A1' }), inv({ no: 'X1', buyer: { id: '9999999990', name: 'BAŞKASI' } })])
    d.settings.clients.push({ id: 'm2', name: 'İKİNCİ', taxIds: [S2] })
    d.invoices.push(inv({ no: 'A2', buyer: { id: S2, name: 'İKİNCİ' } }))
    const r = buildTemplateExport(GIDER, buildRows(d))
    expect(r.unknownSide).toBe(1)
    expect(r.docs).toBe(2)
    expect(r.clients).toBe(2)
  })
})
