import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  cellNumber,
  convertIsletmeGider,
  convertIsletmeSatis,
  CONVERTERS,
  listKind,
  parseDocDate,
  splitPersonName,
  taxIdText,
  type SheetCell,
} from '../src/core/convert'
import { readSheetValues, writeSheetSpec } from '../src/main/excel'
import { EXAMPLES, realValue } from './helpers/samples'

const HEAD = [
  'Alıcı VKN', 'Alıcı Ünvan', 'Fatura No', 'Senaryo', 'Fatura Tipi', 'Fatura Tarihi', 'Gönderici VKN', 'Gönderici Ünvan', 'Durum',
  'Vergiler Hariç Tutar', 'KDV Toplamı', 'Tevkifat Toplamı', 'Ek Vergiler', 'İlk Tevkifat Kodu',
  'KDV %0', 'KDV %1', 'KDV %10', 'KDV %20', 'KDV Diğer', 'KDV %0 Matrah', 'KDV %1 Matrah', 'KDV %10 Matrah', 'KDV %20 Matrah', 'KDV Diğer Matrah',
  'Para Birimi', 'Kur', 'Açıklama',
]

type RowIn = Partial<Record<(typeof HEAD)[number], SheetCell>>
const sheet = (...rows: RowIn[]): SheetCell[][] => [HEAD, ...rows.map((r) => HEAD.map((h) => r[h] ?? null))]
const base: RowIn = { 'Alıcı VKN': '10990012518', 'Alıcı Ünvan': 'AHMET DEMİR', 'Fatura Tipi': 'Satış', Durum: 'Onaylandı', 'Para Birimi': 'TRY', Kur: '-' }

const col = (res: ReturnType<typeof convertIsletmeGider>, header: string) => {
  const i = res.sheet.columns.findIndex((c) => c.header === header)
  return res.sheet.rows.map((r) => r[i])
}

describe('Excel dönüştürücü: İşletme Gider Dönüşümü', () => {
  it('ayrıştırıcılar: tarih saatsiz, tutar, VKN baştaki sıfır', () => {
    expect(parseDocDate('31-08-2026 21:24')).toBe('2026-08-31')
    expect(parseDocDate('01.07.2026')).toBe('2026-07-01')
    expect(parseDocDate('2026-08-03T06:54')).toBe('2026-08-03')
    expect(parseDocDate('-')).toBeUndefined()
    expect(cellNumber('1.141,49')).toBe(1141.49)
    expect(cellNumber(228.3)).toBe(228.3)
    expect(cellNumber('-')).toBeUndefined()
    expect(taxIdText(199001042)).toBe('0199001042')
    expect(taxIdText('10990012518')).toBe('10990012518')
  })

  it('birden çok KDV oranı: oran başına bir satır; diğer değerler aynı', () => {
    const res = convertIsletmeGider(
      sheet({
        ...base, 'Fatura No': 'MEF2026000170074', 'Fatura Tarihi': '24-08-2026 20:07', 'Gönderici VKN': '3099001553', 'Gönderici Ünvan': 'GİMSA PERAKENDE',
        'Vergiler Hariç Tutar': 7001.32, 'KDV Toplamı': 914.28,
        'KDV %1': 19.93, 'KDV %1 Matrah': 1992.57, 'KDV %10': 107.4, 'KDV %10 Matrah': 1074, 'KDV %20': 786.95, 'KDV %20 Matrah': 3934.75,
      }),
    )
    expect(res.invoices).toBe(1)
    expect(res.sheet.rows).toHaveLength(3)
    expect(col(res, 'KDV ORANI')).toEqual([1, 10, 20])
    expect(col(res, 'ALINAN MAL BEDELİ')).toEqual([1992.57, 1074, 3934.75])
    expect(col(res, 'İNDİRİLECEK KDV')).toEqual([19.93, 107.4, 786.95])
    expect(new Set(col(res, 'BELGE NO'))).toEqual(new Set(['MEF2026000170074']))
    expect(new Set(col(res, 'TARİH'))).toEqual(new Set(['24-08-2026']))
    expect(new Set(col(res, 'BELGE TARİHİ'))).toEqual(new Set(['24-08-2026']))
    expect(new Set(col(res, 'TCK/VKN'))).toEqual(new Set(['3099001553']))
    expect(new Set(col(res, 'BELGE TÜRÜ'))).toEqual(new Set(['EFAT']))
    expect(new Set(col(res, 'DBS ALIŞ TÜRÜ'))).toEqual(new Set(['Normal Alım']))
    // Sınıflandırma sütunları boş kalır
    for (const h of ['HESAP KODU', 'HESAP ADI', 'GENEL GİDER', 'DBS GİDER\nKAYIT TÜRÜ', 'DBS GİDER\nKAYIT ALT TÜRÜ']) expect(new Set(col(res, h))).toEqual(new Set([null]))
    expect(res.issues).toEqual([])
    expect(res.sourceTotals).toEqual({ base: 7001.32, vat: 914.28 })
  })

  it('açıklamaya (satıcı unvanı, Türkçe sıra) göre sıralar; %0 satırı da alınır', () => {
    const res = convertIsletmeGider(
      sheet(
        { ...base, 'Fatura No': 'A1', 'Fatura Tarihi': '31-08-2026 10:00', 'Gönderici VKN': '1111111111', 'Gönderici Ünvan': 'Deniz A.Ş.', 'KDV %20': 2, 'KDV %20 Matrah': 10 },
        { ...base, 'Fatura No': 'A2', 'Fatura Tarihi': '05-08-2026 10:00', 'Gönderici VKN': '2222222222', 'Gönderici Ünvan': 'Çınar Ltd', 'KDV %0': 0, 'KDV %0 Matrah': 40 },
        { ...base, 'Fatura No': 'A3', 'Fatura Tarihi': '01-08-2026 10:00', 'Gönderici VKN': '3333333333', 'Gönderici Ünvan': 'Can Ticaret', 'KDV %10': 1, 'KDV %10 Matrah': 10 },
        { ...base, 'Fatura No': 'A4', 'Fatura Tarihi': '02-08-2026 10:00', 'Gönderici VKN': '1111111111', 'Gönderici Ünvan': 'DENİZ A.Ş.', 'KDV %20': 4, 'KDV %20 Matrah': 20 },
      ),
    )
    expect(col(res, 'AÇIKLAMA')).toEqual(['Can Ticaret', 'Çınar Ltd', 'DENİZ A.Ş.', 'Deniz A.Ş.'])
    expect(col(res, 'BELGE NO')).toEqual(['A3', 'A2', 'A4', 'A1'])
    expect(col(res, 'KDV ORANI')[1]).toBe(0)
    expect(col(res, 'ALINAN MAL BEDELİ')[1]).toBe(40)
    expect(res.period).toBe('2026-08')
    expect(res.client).toEqual({ taxId: '10990012518', name: 'AHMET DEMİR' })
    expect(CONVERTERS[0].fileName(res.period)).toBe('08-26 Mal Alış - Gider')
  })

  it('uyarılar: tevkifat, ek vergi, KDV Diğer, döviz, tutarsız toplam, aynı fatura; tutarsız satır alınmaz', () => {
    const res = convertIsletmeGider(
      sheet(
        { ...base, 'Fatura No': 'T1', 'Fatura Tarihi': '10-08-2026 00:00', 'Gönderici VKN': '1', 'Gönderici Ünvan': 'X', 'KDV %20': 40, 'KDV %20 Matrah': 200, 'Tevkifat Toplamı': 20, 'İlk Tevkifat Kodu': '603', 'Ek Vergiler': 46.98, 'Vergiler Hariç Tutar': 200, 'KDV Toplamı': 40 },
        { ...base, 'Fatura No': 'T2', 'Fatura Tarihi': '11-08-2026', 'Gönderici VKN': '2', 'Gönderici Ünvan': 'Y', 'KDV Diğer': 5, 'KDV Diğer Matrah': 100 },
        { ...base, 'Fatura No': 'T3', 'Fatura Tarihi': '12-08-2026', 'Gönderici VKN': '3', 'Gönderici Ünvan': 'Z', 'Para Birimi': 'USD', Kur: 40, 'KDV %20': 2, 'KDV %20 Matrah': 10 },
        { ...base, 'Fatura No': 'T4', 'Fatura Tarihi': '13-08-2026', 'Gönderici VKN': '4', 'Gönderici Ünvan': 'W', 'KDV %20': 2, 'KDV %20 Matrah': 10, 'Vergiler Hariç Tutar': 12 },
        { ...base, 'Fatura No': 'T1', 'Fatura Tarihi': '10-08-2026', 'Gönderici VKN': '1', 'Gönderici Ünvan': 'X', 'KDV %20': 40, 'KDV %20 Matrah': 200 },
        { ...base, 'Fatura No': 'T5', 'Fatura Tarihi': '14-08-2026', 'Gönderici VKN': '5', 'Gönderici Ünvan': 'V' },
      ),
    )
    const texts = res.issues.map((i) => `${i.row}:${i.level}:${i.text}`)
    expect(texts.some((t) => t.startsWith('2:warn:Tevkifatlı fatura (kod 603)'))).toBe(true)
    expect(texts.some((t) => t.startsWith('2:info:Ek vergiler'))).toBe(true)
    expect(texts.some((t) => t.startsWith('3:warn:"KDV Diğer"') && t.includes('%5'))).toBe(true)
    expect(texts.some((t) => t.startsWith('4:info:USD'))).toBe(true)
    expect(texts.some((t) => t.startsWith('5:warn:KDV matrahları toplamı'))).toBe(true)
    expect(texts.some((t) => t.startsWith('6:warn:Aynı fatura 2. satırda'))).toBe(true)
    expect(texts.some((t) => t.startsWith('7:warn:Tutar yok'))).toBe(true)
    expect(res.skipped).toBe(1)
    expect(res.invoices).toBe(5)
    const z = res.sheet.rows[col(res, 'BELGE NO').indexOf('T3')]
    expect(z[res.sheet.columns.findIndex((c) => c.header === 'ALINAN MAL BEDELİ')]).toBe(400)
    const y = res.sheet.rows[col(res, 'BELGE NO').indexOf('T2')]
    expect(y[res.sheet.columns.findIndex((c) => c.header === 'KDV ORANI')]).toBe(5)
  })

  it('başka biçimdeki dosyada anlaşılır hata verir', () => {
    expect(() => convertIsletmeGider([['Unvan', 'VKN'], ['A', '1']])).toThrow(/gelen fatura listesi biçiminde değil/)
  })
})

const RAW = resolve(EXAMPLES, 'excel template', 'İşletme Gider Dönüşümü', '08 mal alış HAM hali.xlsx')
const TEMPLATE = resolve(EXAMPLES, 'excel template', 'İşletme Gider Dönüşümü', '07-26 Mal Alış - Gider.xlsx')

describe.skipIf(!existsSync(RAW) || !existsSync(TEMPLATE))('Excel dönüştürücü: örnek dosyalar', () => {
  it('ham listeyi şablona çevirir: başlıklar birebir, toplamlar kaynakla aynı', async () => {
    const res = convertIsletmeGider(await readSheetValues(RAW))
    expect(res.invoices).toBe(107)
    // 107 fatura; BİM 2 oran, GİMSA 3 x 3 oran -> 7 ek satır
    expect(res.sheet.rows).toHaveLength(114)
    expect(res.issues.filter((i) => i.level === 'warn')).toEqual([])
    expect(res.period).toBe('2026-08')
    const sum = (k: 'base' | 'vat') => Math.round(res.totals.reduce((s, t) => s + t[k], 0) * 100) / 100
    expect(Math.abs(sum('base') - res.sourceTotals.base)).toBeLessThanOrEqual(0.05)
    expect(Math.abs(sum('vat') - res.sourceTotals.vat)).toBeLessThanOrEqual(0.05)

    const names = col(res, 'AÇIKLAMA') as string[]
    const collator = new Intl.Collator('tr', { sensitivity: 'base', numeric: true })
    for (let i = 1; i < names.length; i++) expect(collator.compare(names[i - 1], names[i])).toBeLessThanOrEqual(0)
    expect(col(res, 'TARİH').every((d) => typeof d === 'string' && /^\d{2}-\d{2}-\d{4}$/.test(d))).toBe(true)

    // Yazılan dosya: şablonun başlık satırı birebir, VKN metin (baştaki sıfır), tarih metin, tutar sayı
    const dir = mkdtempSync(join(tmpdir(), 'aphos-convert-'))
    try {
      const out = join(dir, 'out.xlsx')
      await writeSheetSpec(res.sheet, out)
      const [written, template] = [await readSheetValues(out), await readSheetValues(TEMPLATE)]
      expect(written[0]).toEqual(template[0])
      expect(written).toHaveLength(115)
      const amazon = written.find((r) => r[17] === '3012026000741539')!
      expect(amazon[0]).toBe('31-08-2026')
      expect(amazon[11]).toBe(realValue('0199001042'))
      expect(amazon[24]).toBe(20)
      expect(amazon[29]).toBe(4362.68)
      expect(amazon[30]).toBe(872.54)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

const HEAD_S = [
  'Gönderici VKN', 'Gönderici Ünvan', 'Fatura No', 'Senaryo', 'Fatura Tipi', 'Fatura Tarihi', 'Alıcı Ünvan', 'Alıcı VKN', 'Statü',
  'Vergiler Hariç Tutar', 'KDV Toplamı', 'KDV %0', 'KDV %10', 'KDV %20', 'KDV %0 Matrah', 'KDV %10 Matrah', 'KDV %20 Matrah', 'Para Birimi', 'Kur',
]
type SalesIn = Partial<Record<(typeof HEAD_S)[number], SheetCell>>
const salesSheet = (...rows: SalesIn[]): SheetCell[][] => [HEAD_S, ...rows.map((r) => HEAD_S.map((h) => r[h] ?? null))]
const sale: SalesIn = {
  'Gönderici VKN': '10990012518', 'Gönderici Ünvan': 'AHMET DEMİR', Senaryo: 'E-Arsiv', 'Fatura Tipi': 'Satış', 'Alıcı VKN': '11111111111',
  Statü: 'Oluşturuldu', 'Para Birimi': 'TRY', Kur: '-',
}

describe('Excel dönüştürücü: İşletme Satışlar Dönüşümü', () => {
  it('Adı / Soyadı: iki sözcükte biri biri, daha uzunsa ilk ikisi Adı', () => {
    expect(splitPersonName('Ayça Eyvazlı')).toEqual({ first: 'Ayça', last: 'Eyvazlı' })
    expect(splitPersonName('Yakup Sinan Mangan')).toEqual({ first: 'Yakup Sinan', last: 'Mangan' })
    expect(splitPersonName(' Ayşe  Nur Kaya Demir ')).toEqual({ first: 'Ayşe Nur', last: 'Kaya Demir' })
    expect(splitPersonName('Tek')).toEqual({ first: 'Tek', last: '' })
  })

  it('satırlar: kaynak sırası, iptal alınmaz, istisna ihracat, VKN\'li alıcı, sabit değerler', () => {
    const res = convertIsletmeSatis(
      salesSheet(
        { ...sale, 'Fatura No': 'S1', 'Fatura Tarihi': '31-08-2026 18:48', 'Alıcı Ünvan': 'Zeynep Ak', 'Vergiler Hariç Tutar': 100, 'KDV Toplamı': 20, 'KDV %20': 20, 'KDV %20 Matrah': 100 },
        { ...sale, 'Fatura No': 'S2', 'Fatura Tarihi': '25-08-2026 18:36', 'Alıcı Ünvan': 'Fatma Eser', Statü: 'İptal Edildi', 'KDV %20': 2, 'KDV %20 Matrah': 10 },
        { ...sale, 'Fatura No': 'S3', 'Fatura Tipi': 'İstisna', 'Fatura Tarihi': '05-08-2026 09:44', 'Alıcı Ünvan': 'Aygün Şirinova', 'KDV %0': 0, 'KDV %0 Matrah': 559 },
        { ...sale, 'Fatura No': 'S4', 'Fatura Tarihi': '03-08-2026 13:12', 'Alıcı Ünvan': 'Mehmet Oğuz Örnek', 'Alıcı VKN': '7099001866', 'KDV %10': 1, 'KDV %10 Matrah': 10, 'KDV %20': 4, 'KDV %20 Matrah': 20 },
      ),
    )
    const c = (h: string) => col(res, h)
    expect(res.invoices).toBe(3)
    expect(res.skipped).toBe(1)
    expect(c('BELGE NO')).toEqual(['S1', 'S3', 'S4', 'S4'])
    expect(c('TARİH')).toEqual(['31-08-2026', '05-08-2026', '03-08-2026', '03-08-2026'])
    expect(c('BELGE TARİHİ')).toEqual(c('TARİH'))
    expect(c('AÇIKLAMA')).toEqual(['Zeynep Ak', 'Aygün Şirinova', 'Mehmet Oğuz Örnek', 'Mehmet Oğuz Örnek'])
    // Gerçek VKN/TCKN'li alıcıda (S4) Adı / Soyadı boş
    expect(c('ADI')).toEqual(['Zeynep', 'Aygün', null, null])
    expect(c('SOYADI')).toEqual(['Ak', 'Şirinova', null, null])
    expect(c('KDV ORANI')).toEqual([20, 0, 10, 20])
    expect(c('SATILAN MAL BEDELİ')).toEqual([100, 559, 10, 20])
    expect(c('HESAPLANAN KDV')).toEqual([20, 0, 1, 4])
    // Hesap kodu / adı mükellefe göre değişir: boş. İstisna (%0) = ihracat
    expect(c('HESAP KODU')).toEqual([null, null, null, null])
    expect(c('HESAP ADI')).toEqual([null, null, null, null])
    expect(c('İST./İAD. KODU')).toEqual([null, '301', null, null])
    expect(c('DBS SATIŞ TÜRÜ')).toEqual(['Normal Satışlar', 'Tam İstisna Kapsamına Giren İşlemler', 'Normal Satışlar', 'Normal Satışlar'])
    expect(c('İŞLEM \nTÜRÜ')).toEqual([1100, null, 1100, 1100])
    // Gerçek VKN'li alıcı
    expect(c('TCK/VKN')).toEqual([null, null, '7099001866', '7099001866'])
    expect(c('NİHAİ TÜK.\nSATIŞ')).toEqual(['EVET', 'EVET', 'HAYIR', 'HAYIR'])
    for (const [h, v] of [
      ['BELGE TÜRÜ', 'EAFAT'],
      ['DBS GELİR KAYIT TÜRÜ', 'Mal Satışı'],
      ['DBS GELİR KAYIT ALT TÜRÜ', 'Mal Satışı'],
    ])
      expect(new Set(c(h))).toEqual(new Set([v]))
    const texts = res.issues.map((i) => `${i.row}:${i.level}:${i.text}`)
    expect(texts.some((t) => t.startsWith('3:warn:İptal edilmiş fatura'))).toBe(true)
    expect(texts.some((t) => t.startsWith('4:warn:İstisna (%0) faturası ihracat sayıldı'))).toBe(true)
    expect(texts.some((t) => t.startsWith("5:info:Alıcının VKN/TCKN'si var (7099001866)"))).toBe(true)
    expect(res.client).toEqual({ taxId: '10990012518', name: 'AHMET DEMİR' })
    expect(res.sheet.columns.find((x) => x.header === 'KDV ORANI')?.numFmt).toBeUndefined()
    expect(CONVERTERS[1].fileName(res.period)).toBe('08-26 SATIŞLAR EARŞİV')
  })

  it('liste türü: satış listesi gider dönüşümüne verilse de tanınır', () => {
    const sales = salesSheet(
      { ...sale, 'Fatura No': 'S1', 'Fatura Tarihi': '01-08-2026', 'Alıcı Ünvan': 'A B', 'KDV %20': 2, 'KDV %20 Matrah': 10 },
      { ...sale, 'Fatura No': 'S2', 'Fatura Tarihi': '02-08-2026', 'Alıcı Ünvan': 'C D', 'KDV %20': 2, 'KDV %20 Matrah': 10 },
    )
    expect(listKind(sales)).toBe('sales')
    const purchase = sheet(
      { ...base, 'Fatura No': 'A1', 'Fatura Tarihi': '01-08-2026', 'Gönderici VKN': '1111111112', 'Gönderici Ünvan': 'X', 'KDV %20': 2, 'KDV %20 Matrah': 10 },
      { ...base, 'Fatura No': 'A2', 'Fatura Tarihi': '02-08-2026', 'Gönderici VKN': '2222222223', 'Gönderici Ünvan': 'Y', 'KDV %20': 2, 'KDV %20 Matrah': 10 },
    )
    expect(listKind(purchase)).toBe('purchase')
    expect(CONVERTERS.map((x) => x.kind)).toEqual(['purchase', 'sales'])
    expect(CONVERTERS.map((x) => x.name)).toEqual(['İşletme Gider Dönüşümü', 'İşletme Satışlar Dönüşümü'])
  })
})

const RAW_S = resolve(EXAMPLES, 'excel template', 'İşletme Satışlar Dönüşümü', '08 SATIŞLAR HAM.xlsx')
const TEMPLATE_S = resolve(EXAMPLES, 'excel template', 'İşletme Satışlar Dönüşümü', '07-26 SATIŞLAR EARŞİV.xlsx')

describe.skipIf(!existsSync(RAW_S) || !existsSync(TEMPLATE_S))('Excel dönüştürücü: satış örnek dosyaları', () => {
  it('ham satış listesini şablona çevirir: başlıklar birebir, iptaller dışarıda, toplamlar kaynakla aynı', async () => {
    const rows = await readSheetValues(RAW_S)
    expect(listKind(rows)).toBe('sales')
    const res = convertIsletmeSatis(rows)
    expect(res.invoices).toBe(78)
    expect(res.skipped).toBe(2)
    expect(res.sheet.rows).toHaveLength(78)
    const warns = res.issues.filter((i) => i.level === 'warn').map((i) => i.no)
    expect(warns.sort()).toEqual(['TYA2026000000943', 'TYA2026000000963', 'TYA2026000000990'])
    const sum = (k: 'base' | 'vat') => Math.round(res.totals.reduce((s, t) => s + t[k], 0) * 100) / 100
    expect(Math.abs(sum('base') - res.sourceTotals.base)).toBeLessThanOrEqual(0.05)
    expect(Math.abs(sum('vat') - res.sourceTotals.vat)).toBeLessThanOrEqual(0.05)

    const dir = mkdtempSync(join(tmpdir(), 'aphos-convert-'))
    try {
      const out = join(dir, 'out.xlsx')
      await writeSheetSpec(res.sheet, out)
      const [written, template] = [await readSheetValues(out), await readSheetValues(TEMPLATE_S)]
      expect(written[0]).toEqual(template[0])
      const h = (name: string) => written[0].indexOf(name)
      const byNo = (no: string) => written.find((r) => r[h('BELGE NO')] === no)!
      const first = byNo('TYA2026000000996')
      expect(first[h('TARİH')]).toBe('31-08-2026')
      expect([first[h('HESAP KODU')] ?? null, first[h('HESAP ADI')] ?? null]).toEqual([null, null])
      expect(first[h('KDV ORANI')]).toBe(20)
      expect(first[h('SATILAN MAL BEDELİ')]).toBe(1156.67)
      expect(first[h('HESAPLANAN KDV')]).toBe(231.33)
      expect(first[h('İŞLEM \nTÜRÜ')]).toBe(1100)
      const exp = byNo('TYA2026000000943')
      expect([exp[h('HESAP KODU')] ?? null, exp[h('İST./İAD. KODU')], exp[h('DBS SATIŞ TÜRÜ')], exp[h('İŞLEM \nTÜRÜ')] ?? null]).toEqual([
        null,
        '301',
        'Tam İstisna Kapsamına Giren İşlemler',
        null,
      ])
      const vkn = byNo('BIA2026000000034')
      expect([vkn[h('TCK/VKN')], vkn[h('NİHAİ TÜK.\nSATIŞ')], vkn[h('ADI')] ?? null, vkn[h('SOYADI')] ?? null]).toEqual([realValue('7099001866'), 'HAYIR', null, null])
      expect(written.some((r) => r[h('BELGE NO')] === 'TYA2026000000990')).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
