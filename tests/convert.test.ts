import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cellNumber, convertIncomingToDbsPurchase, CONVERTERS, parseDocDate, taxIdText, type SheetCell } from '../src/core/convert'
import { readSheetValues, writeSheetSpec } from '../src/main/excel'
import { EXAMPLES } from './helpers/samples'

const HEAD = [
  'Alıcı VKN', 'Alıcı Ünvan', 'Fatura No', 'Senaryo', 'Fatura Tipi', 'Fatura Tarihi', 'Gönderici VKN', 'Gönderici Ünvan', 'Durum',
  'Vergiler Hariç Tutar', 'KDV Toplamı', 'Tevkifat Toplamı', 'Ek Vergiler', 'İlk Tevkifat Kodu',
  'KDV %0', 'KDV %1', 'KDV %10', 'KDV %20', 'KDV Diğer', 'KDV %0 Matrah', 'KDV %1 Matrah', 'KDV %10 Matrah', 'KDV %20 Matrah', 'KDV Diğer Matrah',
  'Para Birimi', 'Kur', 'Açıklama',
]

type RowIn = Partial<Record<(typeof HEAD)[number], SheetCell>>
const sheet = (...rows: RowIn[]): SheetCell[][] => [HEAD, ...rows.map((r) => HEAD.map((h) => r[h] ?? null))]
const base: RowIn = { 'Alıcı VKN': '14134054754', 'Alıcı Ünvan': 'AHMET DEMİR', 'Fatura Tipi': 'Satış', Durum: 'Onaylandı', 'Para Birimi': 'TRY', Kur: '-' }

const col = (res: ReturnType<typeof convertIncomingToDbsPurchase>, header: string) => {
  const i = res.sheet.columns.findIndex((c) => c.header === header)
  return res.sheet.rows.map((r) => r[i])
}

describe('Excel dönüştürücü: Gelen fatura listesi -> Mal Alış - Gider', () => {
  it('ayrıştırıcılar: tarih saatsiz, tutar, VKN baştaki sıfır', () => {
    expect(parseDocDate('31-08-2026 21:24')).toBe('2026-08-31')
    expect(parseDocDate('01.07.2026')).toBe('2026-07-01')
    expect(parseDocDate('2026-08-03T06:54')).toBe('2026-08-03')
    expect(parseDocDate('-')).toBeUndefined()
    expect(cellNumber('1.141,49')).toBe(1141.49)
    expect(cellNumber(228.3)).toBe(228.3)
    expect(cellNumber('-')).toBeUndefined()
    expect(taxIdText(680972288)).toBe('0680972288')
    expect(taxIdText('14134054754')).toBe('14134054754')
  })

  it('birden çok KDV oranı: oran başına bir satır; diğer değerler aynı', () => {
    const res = convertIncomingToDbsPurchase(
      sheet({
        ...base, 'Fatura No': 'MEF2026000170074', 'Fatura Tarihi': '24-08-2026 20:07', 'Gönderici VKN': '3951685083', 'Gönderici Ünvan': 'GİMSA PERAKENDE',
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
    expect(new Set(col(res, 'TCK/VKN'))).toEqual(new Set(['3951685083']))
    expect(new Set(col(res, 'BELGE TÜRÜ'))).toEqual(new Set(['EFAT']))
    expect(new Set(col(res, 'DBS ALIŞ TÜRÜ'))).toEqual(new Set(['Normal Alım']))
    // Sınıflandırma sütunları boş kalır
    for (const h of ['HESAP KODU', 'HESAP ADI', 'GENEL GİDER', 'DBS GİDER\nKAYIT TÜRÜ', 'DBS GİDER\nKAYIT ALT TÜRÜ']) expect(new Set(col(res, h))).toEqual(new Set([null]))
    expect(res.issues).toEqual([])
    expect(res.sourceTotals).toEqual({ base: 7001.32, vat: 914.28 })
  })

  it('açıklamaya (satıcı unvanı, Türkçe sıra) göre sıralar; %0 satırı da alınır', () => {
    const res = convertIncomingToDbsPurchase(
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
    expect(res.receiver).toEqual({ taxId: '14134054754', name: 'AHMET DEMİR' })
    expect(CONVERTERS[0].fileName(res.period)).toBe('08-26 Mal Alış - Gider')
  })

  it('uyarılar: tevkifat, ek vergi, KDV Diğer, döviz, tutarsız toplam, aynı fatura; tutarsız satır alınmaz', () => {
    const res = convertIncomingToDbsPurchase(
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
    expect(() => convertIncomingToDbsPurchase([['Unvan', 'VKN'], ['A', '1']])).toThrow(/Gelen Fatura Listesi/)
  })
})

const RAW = resolve(EXAMPLES, 'excel template', '08 mal alış HAM hali.xlsx')
const TEMPLATE = resolve(EXAMPLES, 'excel template', '07-26 Mal Alış - Gider.xlsx')

describe.skipIf(!existsSync(RAW) || !existsSync(TEMPLATE))('Excel dönüştürücü: örnek dosyalar', () => {
  it('ham listeyi şablona çevirir: başlıklar birebir, toplamlar kaynakla aynı', async () => {
    const res = convertIncomingToDbsPurchase(await readSheetValues(RAW))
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
      expect(amazon[11]).toBe('0680972288')
      expect(amazon[24]).toBe(20)
      expect(amazon[29]).toBe(4362.68)
      expect(amazon[30]).toBe(872.54)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
